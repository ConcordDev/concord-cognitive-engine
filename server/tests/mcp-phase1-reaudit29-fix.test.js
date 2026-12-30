// MCP re-audit 29 fix pins: agent-noun surname heads
// (fighter/runner/dealer/ist/er families) govern embedded
// prose incl. camel/plural/possessive/hyphen/underscore,
// legit non-role compounds preserve, dotted identity
// redacts in strip while legit dotted prose preserves;
// mixed subkey containers restrictive-wins on any legit
// sibling, duplicate subkeys union, embedded prose subkey
// separators govern; backtick code spans and marker-split
// separators govern; channel -ory/-arium/-drome/-polis
// and kin place morphology legit with parity; digest
// families/encodings/urn/magnet/swh exact-form preserved,
// identity/credential compound keys redact by segment.
//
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

describe("surname agent-noun heads govern, legit compounds preserve", () => {
  const heads = [
    "prizefighter", "caretaker", "asylumseeker", "drugdealer",
    "birdwatcher", "alchemist", "taxonomist", "numismatist",
    "philatelist", "horologist", "gemologist", "mycologist",
    "lepidopterist", "arachnologist", "malacologist",
    "conchologist", "cetologist", "winnower", "milker",
    "shearer", "bleacher", "streetfighter", "ghostrunner",
    "artdealer", "daytrader", "stocktrader", "cardealer",
    "cryptoinvestor", "angelinvestor", "dogwhisperer",
    "horsewhisperer", "catsitter", "housesitter", "jaywalker",
    "sleepwalker", "smoothtalker", "horsebreeder", "doggroomer",
    "baggagehandler", "sheepherder", "goatherder", "dairyfarmer",
    "troutfisher", "bloodgiver", "risktaker", "truthseeker",
    "jobfinder", "peoplewatcher", "venturecapitalist",
    "scorekeeper", "timekeeper",
  ];
  it("embedded prose forms redact victim and smith whole", () => {
    for (const h of heads) {
      for (const form of [`the ${h} victim smith arrived`,
        `our ${h}: victim smith spoke`,
        `a ${h} named victim smith called`,
        `${h} victim smith arrived today`,
        `the ${h}, victim smith, spoke today`]) {
        const out = strip(form);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${form} -> ${out}`);
      }
      assert.equal(strip(`${h} office today`), `${h} office today`, h);
      assert.equal(strip(`the ${h} office today`),
        `the ${h} office today`, h);
    }
  });
  it("camel/plural/possessive/hyphen/underscore redact whole", () => {
    for (const form of [
      "the PrizeFighter victim smith arrived",
      "the prizefighters victim smith arrived",
      "the PrizeFighters victim smith arrived",
      "the prizefighter's victim smith arrived",
      "the prizefighters' victim smith arrived",
      "the prize-fighter victim smith arrived",
      "the prize_fighter victim smith arrived",
      "the BirdWatcher victim smith arrived",
      "the bird-watchers victim smith arrived",
      "the asylum_seeker victim smith arrived",
      "our DrugDealer: victim smith spoke",
      "the taxonomists victim smith arrived",
      "the Taxonomist victim smith arrived",
    ]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${form} -> ${out}`);
    }
  });
  it("legit non-role compounds and phrases preserve verbatim", () => {
    for (const form of [
      "the snowman arrived today", "snowman office today",
      "the checkmate arrived today", "the estimate arrived today",
      "the talisman arrived today", "the cupholder arrived today",
      "the coffeemaker arrived today", "climate summit today",
      "the climate summit today", "ottoman empire today",
      "the ottoman empire today", "german shepherd today",
      "the german shepherd today", "scorekeeper table today",
      "timekeeper device today", "the intimate arrived today",
      "the ultimate arrived today", "the stalemate arrived today",
      "the roman arrived today", "the cayman arrived today",
      "the pacemaker arrived today", "the icemaker arrived today",
      "the placeholder arrived today", "the potholder arrived today",
      "the computer arrived today", "the printer arrived today",
      "the toaster arrived today", "the blender arrived today",
      "the washer arrived today", "the dryer arrived today",
      "the speaker arrived today", "the heater arrived today",
      "the server arrived today", "the router arrived today",
      "the twist arrived today", "the persist arrived today",
      "the flurbo office today",
    ]) {
      assert.equal(strip(form), form, form);
    }
  });
  it("dotted identity redacts in strip, legit dotted preserves", () => {
    for (const form of ["victim.smith arrived today",
      "the victim.smith office today", "victim.smith today",
      "smith.jones arrived today"]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("jones"), `${form} -> ${out}`);
    }
    for (const form of ["example.com today", "version 1.2.3 today",
      "file.txt today", "the report.pdf arrived today",
      "node.js today", "general.chat today", "chapter 3.5 today",
      "www.example.com today", "the domain example.org office today",
      "data.json today", "style.css today"]) {
      assert.equal(strip(form), form, form);
    }
  });
});

describe("subkey mixed any legit sibling, duplicate union, prose seps", () => {
  it("JSON mixed containers hide, uniform good stays visible", () => {
    const cases = [];
    const visible = new Set();
    // Scope mixed with neutral/published/system siblings,
    // restrictive personal/local, both orders, every home.
    for (const sib of ["global", "syncedglobal", "system", "public"]) {
      for (const bad of ["personal", "local"]) {
        cases.push([`scope${sib}${bad}1`, { data: NEUT(
          `"visibility":"public","scope":{"a":"${bad}","b":"${sib}"}`) }]);
        cases.push([`scope${sib}${bad}2`, { data: NEUT(
          `"visibility":"public","scope":{"a":"${sib}","b":"${bad}"}`) }]);
        cases.push([`scope${sib}${bad}body`, { body_json: NEUT(
          `"visibility":"public","scope":{"a":"${bad}","b":"${sib}"}`) }]);
      }
    }
    cases.push(["scopedupmarker", { data:
      `{"visibility":"public","scope":{"a":"personal","b":"global"},"scope":"global","human":{"summary":"zephyr"}}` }]);
    cases.push(["scopedupmarker2", { data:
      `{"visibility":"public","scope":"global","scope":{"a":"personal","b":"global"},"human":{"summary":"zephyr"}}` }]);
    // Duplicate subkey union at subkey level, both orders.
    cases.push(["dupsub1", { data: NEUT(
      `"visibility":"public","scope":{"a":"personal","a":"public"}`) }]);
    cases.push(["dupsub2", { data: NEUT(
      `"visibility":"public","scope":{"a":"public","a":"personal"}`) }]);
    cases.push(["dupsub3", { body_json: NEUT(
      `"visibility":"public","scope":{"a":"personal","a":"global"}`) }]);
    cases.push(["dupsubgood", { data: NEUT(
      `"scope":{"a":"global","a":"global"}`) }]);
    visible.add("dupsubgood");
    // Source user + node sibling, both orders.
    cases.push(["srcnode1", { data: NEUT(
      `"visibility":"public","source":{"a":"user","b":"node"}`) }]);
    cases.push(["srcnode2", { data: NEUT(
      `"visibility":"public","source":{"a":"node","b":"user"}`) }]);
    cases.push(["srcgood", { data: NEUT(
      `"source":{"a":"system","b":"node"}`) }]);
    // srcgood: node alone is not a legit source value, but a
    // uniform container with no user value stays as before
    // only if it was visible; do not pin it either way here.
    cases.pop();
    for (const [marker, bad, good] of MARKERS) {
      cases.push([`${marker}good2`,
        { data: NEUT(`"${marker}":{"a":"${good}","b":"${good}"}`) }]);
      visible.add(`${marker}good2`);
    }
    expectVisible(cases, visible);
  });
  it("embedded prose subkey separators govern, legit stays visible", () => {
    const cases = [];
    const visible = new Set();
    const forms = (marker, bad, good) => [
      [`x ${marker} > my note > ${bad} y`,
        `x ${marker} > my note > ${good} y`],
      [`x ${marker} -- my note -- ${bad} y`,
        `x ${marker} -- my note -- ${good} y`],
      [`x ${marker} / my note / ${bad} y`,
        `x ${marker} / my note / ${good} y`],
      [`${marker}: my note: ${bad}`, `${marker}: my note: ${good}`],
      [`${marker}=my note=${bad}`, `${marker}=my note=${good}`],
      [`x ${marker} my.note=${bad} y`, `x ${marker} my.note=${good} y`],
      [`x ${marker} my/note=${bad} y`, `x ${marker} my/note=${good} y`],
      [`x ${marker} 123=${bad} y`, `x ${marker} 123=${good} y`],
      [`x ${marker} 1=${bad} y`, `x ${marker} 1=${good} y`],
      [`x ${marker} __proto__=${bad} y`,
        `x ${marker} __proto__=${good} y`],
      [`x ${marker} café=${bad} y`, `x ${marker} café=${good} y`],
      [`x ${marker} naïve=${bad} y`, `x ${marker} naïve=${good} y`],
      [`x ${marker} one two three four five six seven eight nine=${bad} y`,
        `x ${marker} one two three four five six seven eight nine=${good} y`],
      [`${bad} << my note << ${marker}`,
        `${good} << my note << ${marker}`],
    ];
    for (const [marker, bad, good] of MARKERS) {
      forms(marker, bad, good).forEach(([badForm, goodForm], i) => {
        cases.push([`${marker}f${i}`, prose(badForm)]);
        cases.push([`${marker}f${i}good`, prose(goodForm)]);
        visible.add(`${marker}f${i}good`);
      });
    }
    expectVisible(cases, visible);
  });
});

describe("backtick code spans and marker-split separators govern", () => {
  it("code-span wraps redact identity, legit wraps preserve", () => {
    for (const form of ["`victim smith` arrived today",
      "``victim smith`` arrived", "join `victim-123` today",
      "join `general`123 today"]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("123"), `${form} -> ${out}`);
    }
    for (const form of ["join `general-aa` today",
      "`general chat` today", "the `general` office today"]) {
      assert.equal(strip(form), form, form);
    }
  });
  it("marker split by separator governs, essay stays visible", () => {
    const cases = [];
    const visible = new Set();
    const seps = ["`", "\u{10fffe}", "\u{10ffff}", "§", "†", "😀"];
    seps.forEach((x, i) => {
      cases.push([`split${i}`, prose(`vis${x}ibility private`)]);
      cases.push([`splitpub${i}`, prose(`vis${x}ibility public`)]);
      visible.add(`splitpub${i}`);
      cases.push([`splitempty${i}`, prose(`x vis${x}ibility private y`)]);
    });
    cases.push(["btmarker", prose("`visibility` private")]);
    cases.push(["btmarkerpub", prose("`visibility` public")]);
    visible.add("btmarkerpub");
    cases.push(["btvalue", prose("visibility `private`")]);
    cases.push(["btpair", prose("`visibility: private`")]);
    cases.push(["essay1", prose("essay we discussed visibility: private in class")]);
    visible.add("essay1");
    expectVisible(cases, visible);
  });
});

describe("channel place morphology families legit, bad redact", () => {
  const stems = [
    "priory", "chantry", "vestry", "oratory", "depository",
    "repository", "dormitory", "observatory", "laboratory",
    "conservatory", "rectory", "pantry", "ministry", "registry",
    "dolphinarium", "oceanarium", "insectarium", "herbarium",
    "sanitarium", "solarium", "velodrome", "aerodrome",
    "hippodrome", "metropolis", "acropolis", "necropolis",
    "yemekhane", "cayhane", "kahvehane", "noraebang", "pcbang",
    "chaiguan", "teaguan", "wuguan", "theehuis", "koffiehuis",
    "raadhuis", "brouwerij", "bakkerij", "slagerij", "boerderij",
    "karczma", "kafana", "ravintola", "dhaba", "warung",
  ];
  const comp = "smith-" + "jones-".repeat(30) + "brown";
  const bad = [
    ...stems.flatMap((s) => [s + "123", s + "-123", s + "-victim",
      s + "✂123", s + "$123", s + "-iv", s + "iv"]),
    "priory-chat-" + comp, "priory-" + comp,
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

describe("digest families/encodings exact, compound identity keys redact", () => {
  const hex = (n) => "abcdef0123456789".repeat(Math.ceil(n / 16)).slice(0, n);
  const b64url = (n) =>
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
      .repeat(Math.ceil(n / 64)).slice(0, n);
  const b32 = (n) => "abcdefghijklmnopqrstuvwxyz234567"
    .repeat(Math.ceil(n / 32)).slice(0, n);
  const b32hex = (n) => "0123456789abcdefghijklmnopqrstuv"
    .repeat(Math.ceil(n / 32)).slice(0, n);
  const values = [
    `halfsiphash:${hex(8)}`, `blake2bp:${hex(128)}`,
    `blake2sp:${hex(64)}`, `djb2:${hex(8)}`, `sdbm:${hex(8)}`,
    `joaat:${hex(8)}`, `jenkins:${hex(8)}`, `pearson:${hex(8)}`,
    `buzhash:${hex(8)}`, `rabinhash:${hex(16)}`,
    `superfasthash:${hex(8)}`, `lookup3:${hex(8)}`,
    `poly1305:${hex(32)}`, `hmac:${hex(64)}`, `cmac:${hex(32)}`,
    `gmac:${hex(32)}`, `blake2bmac:${hex(64)}`,
    `argon2id:${hex(64)}`, `argon2i:${hex(64)}`,
    `bcrypt:${hex(64)}`, `scrypt:${hex(64)}`,
    `yescrypt:${hex(64)}`, `ntlm:${hex(32)}`, `nthash:${hex(32)}`,
    `lmhash:${hex(32)}`,
    `sha256:${b32hex(52)}`, `sha1:${b32hex(32)}`,
    `crc64:${b64url(11)}`, `xxhash64:${b64url(11)}`,
    `siphash:${b64url(11)}`, `fletcher64:${b64url(11)}`,
    `crc32:${b64url(6)}`, `adler32:${b64url(6)}`,
    `crc64:${b32(13)}`, `crc32:${b32(7)}`, `adler32:${b32(7)}`,
    `magnet:?xt=urn:btih:${hex(64)}`,
    `magnet:?xt=urn:btmh:${hex(68)}`,
    `magnet:?xt=urn:sha1:${hex(40)}`,
    `urn:btmh:${hex(68)}`, `urn:sha1:${hex(40)}`,
    `urn:ed2k:${hex(32)}`, `urn:md5:${hex(32)}`,
    `urn:sha256:${hex(64)}`, `urn:isbn:9780134685991`,
    `urn:isbn:978-0-13-468599-1`,
    `swh:1:rev:${hex(40)}`, `swh:1:cnt:${hex(40)}`,
    `tiger:${b64url(32)}`, `whirlpool:${b64url(86)}`,
    `sm3:${b64url(43)}`, `tiger:${b32(39)}`,
    `whirlpool:${b32(103)}`, `sm3:${b32(52)}`,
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
  it("identity/credential compound keys redact exact digest", () => {
    const digest = `sha256:${hex(64)}`;
    const badKeys = [
      "targetHash", "hostHash", "founderHash", "moderatorHash",
      "entityHash", "individualHash", "passwordHash", "tokenHash",
      "secretHash", "credentialHash", "emailHash", "phoneHash",
      "ipHash", "nameHash", "walletHash", "addressHash", "keyHash",
      "apiKeyHash", "privateKeyHash", "rootPassword", "rootUser",
      "rootToken", "rootSecret", "rootKey", "browserFingerprint",
      "canvasFingerprint", "audioFingerprint", "fontFingerprint",
      "keyFingerprint", "hashOfUser", "digestOfOwner",
      "passwordDigest", "tokenDigest", "secretDigest", "emailDigest",
      "password_hash", "token-hash", "userHash", "ownerDigest",
      "hashOfPassword", "fingerprintOfBrowser", "deviceFingerprint",
      "sessionHash", "accountHash", "profileDigest", "teacherHash",
    ];
    for (const k of badKeys) {
      assert.notEqual(stripIdentityFields({ [k]: digest })[k], digest, k);
      assert.notEqual(stripIdentityFields({ outer: { [k]: digest } })
        .outer[k], digest, `outer ${k}`);
      const json = strip(JSON.stringify({ [k]: digest }));
      assert.ok(!json.includes(hex(64)), `json ${k} -> ${json}`);
      const pair = strip(`${k}: ${digest}`);
      assert.ok(!pair.includes(hex(64)), `pair ${k} -> ${pair}`);
    }
  });
  it("tail/short/mismatch/owner-key forms still redact", () => {
    for (const [k, v] of [
      ["owner", `sha256:${hex(64)}`], ["owner", `halfsiphash:${hex(8)}`],
      ["owner", `magnet:?xt=urn:btih:${hex(64)}`],
      ["owner", `urn:isbn:9780134685991`],
      ["v", `halfsiphash:${hex(15)}`], ["v", `djb2:${hex(15)}`],
      ["v", `poly1305:${hex(16)}`], ["v", `ntlm:${hex(16)}`],
      ["v", `sha256:${b32hex(51)}`], ["v", `crc64:${b64url(10)}`],
      ["v", `crc32:${b64url(5)}`],
      ["v", `magnet:?xt=urn:btih:${hex(63)}`],
      ["v", `urn:sha1:${hex(39)}`], ["v", `swh:1:rev:${hex(39)}`],
      ["hash", `tiger:${b64url(31)}`],
      ["contentHash", "victim123"],
    ]) {
      assert.notEqual(stripIdentityFields({ [k]: v })[k], v, `${k} ${v}`);
    }
    for (const v of [`sha256:${hex(64)}`, `halfsiphash:${hex(8)}`,
      `magnet:?xt=urn:btih:${hex(64)}`, `tiger:${b64url(32)}`]) {
      const tail = strip(`fingerprint ${v} smith`);
      assert.ok(!tail.includes("smith"), `fingerprint ${v} -> ${tail}`);
    }
  });
});
