// MCP re-audit 28 fix pins: plane-16 noncharacters and
// ASCII backtick govern like every other separator;
// surname embedded prose governs for compound-decomposed
// and role-suffix heads (headcoach, districtattorney,
// necromancer, spymaster) incl. camel/plural, legit
// office-today preserved; subkey mixed containers are
// restrictive-wins uniform, embedded/prefixed prose
// subkeys govern, arrow subkey chain legit stays visible;
// channel place morphology (pizzeria, creperie, auberge,
// ryokan, onsen, hammam, sauna, burgerjoint) legit bare
// and -aa/-chat/-team/today with strip/redact/{channel}/
// join/timeline parity, bad forms redact; digest variant
// suffixes, base64url/base32 encodings, magnet btih and
// compound digest keys exact-form preserved, security
// forms still redact.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { stripIdentityFields, redactChannelName }
  from "../lib/mcp-public-tools.js";
import registerEventTimelineMacros from "../domains/event-timeline.js";
import { listRecent, stats } from "../lib/event-timeline.js";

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

describe("plane-16 noncharacters and backtick govern", () => {
  const seps = ["\u{10fffe}", "\u{10ffff}", "`"];
  it("owner/beadle/join redact, general<sep>aa legit, parity", () => {
    for (const x of seps) {
      const owner = strip(`owner: victim${x}smith`);
      assert.ok(!owner.includes("victim") && !owner.includes("smith"),
        `owner ${JSON.stringify(x)} -> ${owner}`);
      const beadle = strip(`beadle${x}victim smith`);
      assert.ok(!beadle.includes("victim") && !beadle.includes("smith"),
        `beadle ${JSON.stringify(x)} -> ${beadle}`);
      const joined = strip(`join general${x}123 today`);
      assert.ok(!joined.includes("123"),
        `join ${JSON.stringify(x)} -> ${joined}`);
      assert.equal(strip(`general${x}aa`), `general${x}aa`,
        `legit ${JSON.stringify(x)}`);
      assert.equal(redactChannelName(`general${x}aa`), `general${x}aa`,
        `redact legit ${JSON.stringify(x)}`);
      assert.equal(strip(`general${x}123`),
        redactChannelName(`general${x}123`),
        `parity ${JSON.stringify(x)}`);
    }
  });
  it("marker direct and blank-bracket forms govern both ways", () => {
    const cases = [];
    const visible = new Set();
    seps.forEach((x, i) => {
      cases.push([`direct${i}`, prose(`visibility${x}private`)]);
      cases.push([`directpub${i}`, prose(`visibility${x}public`)]);
      visible.add(`directpub${i}`);
      cases.push([`blankgt${i}`, prose(`visibility\n\n${x}>private`)]);
      cases.push([`blankgtpub${i}`, prose(`visibility\n\n${x}>public`)]);
      visible.add(`blankgtpub${i}`);
      cases.push([`blank${i}`, prose(`visibility\n\n${x}private`)]);
      cases.push([`blankpub${i}`, prose(`visibility\n\n${x}public`)]);
      visible.add(`blankpub${i}`);
    });
    expectVisible(cases, visible);
  });
});

describe("surname embedded compound/suffix heads govern", () => {
  const heads = [
    "necromancer", "pyromancer", "chronomancer", "archmage",
    "battlemage", "bloodmage", "spymaster", "ringmaster",
    "taskmaster", "guildmaster", "swordmaster", "beastmaster",
    "puppetmaster", "webmaster", "postmaster", "toastmaster",
    "quizmaster", "headcoach", "assistantcoach",
    "districtattorney", "attorneygeneral", "nursepractitioner",
    "registerednurse", "productowner", "chiefoperatingofficer",
    "chieffinancialofficer", "chieftechnologyofficer",
    "generalcounsel", "schoolteacher", "policeofficer",
    "correctionsofficer", "salesmanager", "storemanager",
    "districtmanager", "softwaredeveloper", "systemsengineer",
    "networkengineer", "dataanalyst", "caseworker",
    "physicianassistant", "executiveassistant", "primeminister",
    "foreignminister", "secretarygeneral", "inspectorgeneral",
    "surgeongeneral", "lieutenantgovernor", "wordsmith",
    "songsmith", "grandvizier", "chiefmate", "headwaiter",
    "deputysheriff", "vicechancellor", "seniorpartner",
    "leadengineer", "salesrepresentative", "specialagent",
    "secretagent", "talentagent", "storeclerk", "courtclerk",
    "chairperson", "salesperson", "cameraperson",
    "congressperson", "ombudsperson", "master", "counsel",
    "mage", "smith", "assistant", "leader", "worker",
    "keeper", "holder", "bearer", "maker", "bodegaowner",
    "pizzeriaowner", "saunaowner", "ryokanowner",
  ];
  it("embedded prose forms redact victim and smith whole", () => {
    for (const h of heads) {
      for (const form of [`the ${h} victim smith arrived`,
        `our ${h}: victim smith spoke`,
        `a ${h} named victim smith called`,
        `${h} victim smith arrived today`,
        `the ${h}, victim smith, spoke today`]) {
        const out = strip(form);
        const rest = out.replace(h, "");
        assert.ok(!/\bvictim\b/.test(rest) && !/\bsmith\b/.test(rest),
          `${form} -> ${out}`);
      }
      assert.equal(strip(`${h} office today`), `${h} office today`, h);
      assert.equal(strip(`the ${h} office today`),
        `the ${h} office today`, h);
    }
  });
  it("camel and plural embedded forms redact whole", () => {
    for (const form of [
      "the DistrictAttorney victim smith arrived",
      "the HeadCoach victim smith arrived",
      "the ChiefOperatingOfficer victim smith arrived",
      "the NursePractitioner victim smith arrived",
      "the headcoaches victim smith arrived",
      "the districtattorneys victim smith arrived",
      "the necromancers victim smith arrived",
      "the spymasters victim smith arrived",
      "the generals victim smith arrived",
      "the archmages victim smith arrived",
      "our head-coach: victim smith spoke",
      "our district-attorney: victim smith spoke",
    ]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${form} -> ${out}`);
    }
    assert.equal(strip("DistrictAttorney office today"),
      "DistrictAttorney office today");
    assert.equal(strip("the flurbo office today"),
      "the flurbo office today");
  });
});

describe("subkey mixed restrictive-wins, embedded prose governs", () => {
  it("JSON mixed containers hide, uniform good stays visible", () => {
    const cases = [];
    const visible = new Set();
    for (const [marker, bad, good] of MARKERS) {
      cases.push([`${marker}mix1`,
        { data: NEUT(`"${marker}":{"a":"${bad}","b":"${good}"}`) }]);
      cases.push([`${marker}mix2`,
        { data: NEUT(`"${marker}":{"a":"${good}","b":"${bad}"}`) }]);
      cases.push([`${marker}good`,
        { data: NEUT(`"${marker}":{"a":"${good}","b":"${good}"}`) }]);
      visible.add(`${marker}good`);
      cases.push([`${marker}metamix`,
        { metadata_json: NEUT(`"${marker}":{"a":"${bad}","b":"${good}"}`) }]);
    }
    // Public sibling inside the scope container itself.
    cases.push(["scopepubsib", { data:
      `{"scope":"global","scope":{"a":"personal","b":"public"},"human":{"summary":"zephyr"}}` }]);
    cases.push(["scopepubsib2", { data: NEUT(
      `"visibility":"public","scope":{"a":"personal","b":"public"}`) }]);
    cases.push(["scopepubgood", { data: NEUT(
      `"scope":{"a":"global","b":"public"}`) }]);
    visible.add("scopepubgood");
    expectVisible(cases, visible);
  });
  it("embedded/prefixed prose subkeys and arrow chain govern", () => {
    const cases = [];
    const visible = new Set();
    for (const [marker, bad, good] of MARKERS) {
      cases.push([`${marker}emb`, prose(`x ${marker} my note=${bad} y`)]);
      cases.push([`${marker}embgood`,
        prose(`x ${marker} my note=${good} y`)]);
      visible.add(`${marker}embgood`);
      cases.push([`${marker}pre`, prose(`note: ${marker} my note=${bad}`)]);
      cases.push([`${marker}pregood`,
        prose(`note: ${marker} my note=${good}`)]);
      visible.add(`${marker}pregood`);
      cases.push([`${marker}arrow`, prose(`${marker}>>my note>>${bad}`)]);
      cases.push([`${marker}arrowgood`,
        prose(`${marker}>>my note>>${good}`)]);
      visible.add(`${marker}arrowgood`);
    }
    expectVisible(cases, visible);
  });
});

describe("channel place morphology legit, bad forms redact", () => {
  const stems = [
    "pizzeria", "taqueria", "gelateria", "creperie", "fromagerie",
    "charcuterie", "rotisserie", "auberge", "ryokan", "onsen",
    "hammam", "sauna", "burgerjoint", "yogastudio",
    "wellnesscenter", "bodega", "panaderia", "heladeria",
    "cevicheria", "chocolateria", "confiserie", "boucherie",
    "epicerie", "librairie", "pizzajoint", "tacojoint",
    "noodlejoint", "bbqjoint", "wingjoint", "sandwichjoint",
    "bakeshop", "cakeshop", "pieshop", "donutshop", "bagelshop",
    "ramenbar", "noodlebar", "oysterbar", "sushiya", "kissaten",
    "banya", "sento", "minshuku", "albergue", "posada",
    "parador", "hacienda", "steamroom", "infraredsauna",
    "hotspringonsen", "mountainryokan", "villageauberge",
    "fitnesscenter", "yogacenter", "dancestudio", "artstudio",
    "musicstudio", "photostudio", "recordingstudio",
  ];
  const comp = "smith-" + "jones-".repeat(30) + "brown";
  const bad = [
    ...stems.flatMap((s) => [s + "123", s + "-123", s + "-victim",
      s + "✂123", s + "$123", s + "-iv", s + "iv"]),
    "pizzeria-chat-" + comp, "pizzeria-" + comp,
    "victim-aa", "foo-aa", "flurbo-aa",
  ];
  const legit = [...stems,
    ...stems.flatMap((s) => [s + "-aa", s + "-chat", s + "-team"])];
  it("strip = redact exactly, field legit, today/join preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(strip(c), c, c);
      assert.equal(strip(c + " today"), c + " today", c);
      assert.equal(stripIdentityFields({ channel: c }).channel, c, c);
      assert.equal(strip(`join ${c} today`), `join ${c} today`, c);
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
    for (const c of ["victim", "foo", "flurbo"]) {
      assert.equal(redactChannelName(c), "[redacted]", c);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
    }
  });
  it("timeline oracle uniform for place stems", async () => {
    const now = Math.floor(Date.now() / 1000);
    const all = [...bad.map((c) => [c, false]),
      ...legit.map((c) => [c, true])];
    for (let at = 0; at < all.length; at += 40) {
      const chunk = all.slice(at, at + 40);
      const db = new Database(":memory:");
      db.exec(`CREATE TABLE event_timeline_log (id INTEGER, channel TEXT, world_id TEXT,
          actor_kind TEXT, actor_id TEXT, payload_json TEXT, created_at INTEGER);
        CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, data TEXT, body_json TEXT,
          content TEXT, creator_id TEXT, tier TEXT, created_at TEXT);
        CREATE TABLE worlds (id TEXT, status TEXT, visibility TEXT, owner_id TEXT);
        CREATE TABLE ugc_worlds (world_id TEXT, status TEXT, visibility TEXT, author_user_id TEXT);`);
      const ins = db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)");
      chunk.forEach(([c], i) =>
        ins.run(i + 1, c, null, "user", "victim",
          JSON.stringify({ text: "hello" }), now));
      const h = new Map();
      registerEventTimelineMacros((d, a, fn) => h.set(a, fn), { listRecent, stats });
      const authed = { db, actor: { userId: "attacker" } };
      const stChannels = (await h.get("stats")(authed, {})).channels.map((r) => r.channel);
      for (const [c, isLegit] of chunk) {
        if (isLegit) {
          assert.ok(stChannels.includes(c), `stats ${c}`);
          assert.ok((await h.get("search")(authed,
            { query: "hello", channels: [c] })).count >= 1, `search ${c}`);
          assert.ok((await h.get("recent")(authed,
            { channels: [c] })).count >= 1, `recent ${c}`);
        } else {
          assert.ok(!stChannels.includes(c), `stats leaks ${c.slice(0, 60)}`);
          assert.equal((await h.get("search")(authed,
            { query: "hello", channels: [c] })).count, 0, `search ${c.slice(0, 60)}`);
          assert.equal((await h.get("recent")(authed,
            { channels: [c] })).count, 0, `recent ${c.slice(0, 60)}`);
        }
      }
      db.close();
    }
  });
});

describe("digest variants/encodings/compound keys exact-form", () => {
  const hex = (n) => "abcdef0123456789".repeat(Math.ceil(n / 16)).slice(0, n);
  const b64url = (n) =>
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
      .repeat(Math.ceil(n / 64)).slice(0, n);
  const b32 = (n) => "abcdefghijklmnopqrstuvwxyz234567"
    .repeat(Math.ceil(n / 32)).slice(0, n);
  const values = [
    `crc64-we:${hex(16)}`, `crc64-jones:${hex(16)}`,
    `crc64-ecma:${hex(16)}`, `crc32-iso:${hex(8)}`,
    `crc32-bzip2:${hex(8)}`, `crc32-mpeg:${hex(8)}`,
    `crc32-posix:${hex(8)}`, `crc32-castagnoli:${hex(8)}`,
    `crc24:${hex(6)}`, `crc12:${hex(3)}`, `crc16-ccitt:${hex(4)}`,
    `fletcher16:${hex(4)}`, `fletcher32:${hex(8)}`,
    `fletcher64:${hex(16)}`, `siphash24:${hex(16)}`,
    `siphash-2-4:${hex(16)}`, `siphash13:${hex(16)}`,
    `rapidhash:${hex(16)}`, `rapidhash64:${hex(16)}`,
    `mumhash:${hex(16)}`, `mumhash64:${hex(16)}`,
    `murmurhash3-128:${hex(32)}`, `murmur3-128:${hex(32)}`,
    `ahash64:${hex(16)}`, `fxhash64:${hex(16)}`,
    `seahash64:${hex(16)}`, `wyhash64:${hex(16)}`,
    `xxhash64:${hex(16)}`, `adler32:${hex(8)}`,
    `siphash:${hex(16)}`, `hmac-sha256:${hex(64)}`,
    `hmac-sha512:${hex(128)}`, `pbkdf2-sha256:${hex(64)}`,
    `pbkdf2-sha512:${hex(128)}`,
    `sha256:${b64url(43)}`, `sha512:${b64url(86)}`,
    `sha384:${b64url(64)}`, `sha1:${b64url(27)}`,
    `md5:${b64url(22)}`,
    `sha256:${b32(52)}`, `sha1:${b32(32)}`, `md5:${b32(26)}`,
    `sha512:${b32(103)}`, `sha384:${b32(77)}`,
    `magnet:?xt=urn:btih:${hex(40)}`,
    `magnet:?xt=urn:btih:${b32(32).toUpperCase()}`,
  ];
  const keys = ["v", "hash", "digest", "checksum", "fingerprint",
    "contentHash", "fileHash", "blockHash", "txHash",
    "merkleRoot", "rootHash", "stateRoot", "parentHash",
    "previousHash", "contentDigest", "fileChecksum",
    "hashValue", "rootDigest"];
  it("every key x value preserved, outer/array/JSON/today too", () => {
    for (const k of keys) {
      for (const v of values) {
        assert.equal(stripIdentityFields({ [k]: v })[k], v, `${k} ${v}`);
        assert.equal(stripIdentityFields({ outer: { [k]: v } }).outer[k], v,
          `outer ${k} ${v}`);
        assert.deepEqual(stripIdentityFields({ [k]: [v] })[k], [v],
          `array ${k} ${v}`);
        assert.equal(strip(JSON.stringify({ [k]: v })),
          JSON.stringify({ [k]: v }), `json ${k} ${v}`);
      }
    }
    for (const v of values) {
      assert.equal(strip(`${v} today`), `${v} today`, `today ${v}`);
    }
  });
  it("tail/short/mismatch/owner-key forms still redact", () => {
    for (const [k, v] of [
      ["owner", `sha256:${hex(64)}`], ["owner", `crc64-we:${hex(16)}`],
      ["owner", `magnet:?xt=urn:btih:${hex(40)}`],
      ["v", `sha256:${hex(32)}`], ["v", `crc64-we:${hex(15)}`],
      ["v", `crc24:${hex(8)}`], ["v", `fletcher32:${hex(16)}`],
      ["hash", `sha512:${hex(64)}`],
      ["contentHash", `sha256:${hex(32)}`],
      ["contentHash", "victim123"],
      ["v", `sha256:${b64url(42)}`],
      ["v", `sha256:${b32(51)}`],
      ["v", `magnet:?xt=urn:btih:${hex(39)}`],
    ]) {
      assert.notEqual(stripIdentityFields({ [k]: v })[k], v, `${k} ${v}`);
    }
    for (const v of [`sha256:${hex(64)}`, `crc64-we:${hex(16)}`,
      `magnet:?xt=urn:btih:${hex(40)}`, hex(40)]) {
      const tail = strip(`fingerprint ${v} smith`);
      assert.ok(!tail.includes("smith"), `fingerprint ${v} -> ${tail}`);
      const tail2 = strip(`${v} smith`);
      assert.ok(!tail2.includes("smith") || !tail2.includes(v),
        `${v} smith -> ${tail2}`);
    }
  });
});
