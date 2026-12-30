// MCP re-audit 30 fix pins: role-suffix families
// (-or/-ant/-ee/-eer/-ary/-ian/-ess/-mate, winner/
// recipient/laureate kin) govern embedded prose whole
// with legit guards, legit dotted prose preserves;
// subkey restrictive-wins uniform (plain arrays, every
// home incl. tags_json objects, any sibling value,
// separator doublings/reverse forms, subkey shapes,
// uncapped phrase); split markers govern; channel
// strip = redact parity by one shared predicate;
// digest identity/credential segment exclusion broad
// with pair-text parity, surname-before-digest redacts,
// legit digest families/encodings/content keys exact;
// backtick flood linear.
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

describe("role-suffix families govern whole, legit guards preserve", () => {
  const heads = [
    // -or
    "proprietor", "councilor", "coordinator", "facilitator",
    "interrogator", "instigator", "perpetrator", "narrator",
    "testator", "aviator", "agitator", "distributor",
    "contributor", "evaluator", "investigator", "negotiator",
    "mediator", "arbitrator", "commentator", "legislator",
    "inventor", "competitor", "exhibitor", "solicitor",
    "prosecutor", "successor", "predecessor", "confessor",
    "assessor", "ancestor", "neighbor", "warrior", "savior",
    // -ant
    "attendant", "merchant", "applicant", "inhabitant",
    "occupant", "assistant", "consultant", "participant",
    "defendant", "migrant", "immigrant", "tenant",
    "lieutenant", "sergeant", "accountant", "servant",
    "peasant", "infant", "giant", "tyrant", "combatant",
    "contestant", "litigant", "claimant", "registrant",
    // -ee
    "nominee", "interviewee", "licensee", "retiree",
    "escapee", "devotee", "refugee", "trustee", "attendee",
    "absentee", "appointee", "payee", "trainee", "mentee",
    "employee", "detainee", "evacuee", "addressee",
    // -eer
    "rocketeer", "marketeer", "pamphleteer", "musketeer",
    "charioteer", "privateer", "buccaneer", "mutineer",
    "scrutineer", "mountaineer", "profiteer", "racketeer",
    "volunteer", "pioneer", "auctioneer", "engineer",
    "gondolier", "cannoneer", "electioneer",
    // -ary / -ian
    "functionary", "dignitary", "secretary", "missionary",
    "mercenary", "adversary", "beneficiary", "emissary",
    "notary", "actuary", "luminary", "visionary",
    "historian", "librarian", "vegetarian", "pedestrian",
    "guardian", "custodian", "electrician", "technician",
    "physician", "politician", "magician", "comedian",
    "grammarian", "centenarian", "parliamentarian",
    "civilian", "equestrian",
    // -ess
    "songstress", "poetess", "sorceress", "actress",
    "waitress", "hostess", "goddess", "lioness", "tigress",
    "duchess", "countess", "empress", "priestess",
    "seamstress", "laundress", "princess", "baroness",
    "stewardess", "murderess",
    // -mate
    "squadmate", "guildmate", "clanmate", "tablemate",
    "classmate", "roommate", "teammate", "workmate",
    "playmate", "shipmate", "cellmate", "bandmate",
    // winner / recipient / laureate kin
    "prizewinner", "awardrecipient", "nobellaureate",
    "taxpreparer", "windsurfer", "skydiver", "winner",
    "recipient", "laureate", "champion", "medalist",
    "finalist", "contender", "preparer", "surfer", "diver",
    "breadwinner", "grantrecipient", "poetlaureate",
  ];
  it("embedded bare/camel/plural/possessive redact whole", () => {
    for (const h of heads) {
      for (const form of [`the ${h} victim smith arrived`,
        `our ${h}: victim smith spoke`,
        `${h} victim smith arrived today`]) {
        const out = strip(form);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${form} -> ${out}`);
      }
      assert.equal(strip(`${h} office today`), `${h} office today`, h);
    }
    for (const form of [
      "the Proprietor victim smith arrived",
      "the proprietors victim smith arrived",
      "the proprietor's victim smith arrived",
      "the PrizeWinner victim smith arrived",
      "the prizewinners victim smith arrived",
      "the squadmates victim smith arrived",
      "the SquadMate victim smith arrived",
      "the songstresses victim smith arrived",
      "the nominees victim smith arrived",
      "the rocketeers victim smith arrived",
      "the functionaries victim smith arrived",
      "the historians victim smith arrived",
      "the attendants victim smith arrived",
      "the award-recipient victim smith arrived",
      "the nobel_laureate victim smith arrived",
    ]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${form} -> ${out}`);
    }
  });
  it("legit family-shaped words preserve verbatim", () => {
    for (const form of [
      "the color arrived today", "the mirror arrived today",
      "the error arrived today", "the terror arrived today",
      "the harbor arrived today", "the flavor arrived today",
      "the interior arrived today", "the exterior arrived today",
      "the motor arrived today", "the tractor arrived today",
      "the factor arrived today", "the sector arrived today",
      "the vector arrived today", "the reactor arrived today",
      "the sensor arrived today", "the armor arrived today",
      "the rigor arrived today", "the vigor arrived today",
      "the candor arrived today", "the splendor arrived today",
      "the behavior arrived today", "the important arrived today",
      "the constant arrived today", "the instant arrived today",
      "the distant arrived today", "the relevant arrived today",
      "the vacant arrived today", "the pleasant arrived today",
      "the abundant arrived today", "the elegant arrived today",
      "the fragrant arrived today", "the radiant arrived today",
      "the vibrant arrived today", "the covenant arrived today",
      "the warrant arrived today", "the croissant arrived today",
      "the hydrant arrived today", "the lubricant arrived today",
      "the coffee arrived today", "the toffee arrived today",
      "the committee arrived today", "the jubilee arrived today",
      "the career arrived today", "the library arrived today",
      "the dictionary arrived today", "the summary arrived today",
      "the primary arrived today", "the ordinary arrived today",
      "the necessary arrived today", "the temporary arrived today",
      "the boundary arrived today", "the vocabulary arrived today",
      "the median arrived today", "the meridian arrived today",
      "the obsidian arrived today", "the business arrived today",
      "the fortress arrived today", "the mattress arrived today",
      "the harness arrived today", "the darkness arrived today",
      "the kindness arrived today", "the illness arrived today",
      "the fitness arrived today", "the climate arrived today",
      "the estimate arrived today", "the checkmate arrived today",
      "the stalemate arrived today", "the primate arrived today",
      "the snowman arrived today", "the computer arrived today",
      "the flurbo office today",
    ]) {
      assert.equal(strip(form), form, form);
    }
  });
  it("legit dotted prose preserves, dotted identity redacts", () => {
    for (const form of [
      "u.s.a. today", "main.php today", "main.swift today",
      "main.scala today", "main.clj today", "main.erl today",
      "main.ml today", "main.lua today", "main.mm today",
      "main.bash today", "main.zsh today", "main.fish today",
      "main.bat today", "main.cmd today", "example.geo today",
      "example.photo today", "example.engineering today",
      "example.systems today", "example.consulting today",
      "example.entertainment today", "example.com today",
      "file.txt today", "node.js today",
    ]) {
      assert.equal(strip(form), form, form);
    }
    for (const form of ["victim.smith arrived today",
      "smith.jones arrived today"]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("jones"), `${form} -> ${out}`);
    }
  });
});

describe("subkey restrictive-wins uniform, every shape/home/sibling", () => {
  it("plain-array mixed hides every home, uniform stays visible", () => {
    const cases = [];
    const visible = new Set();
    const homes = ["data", "body_json", "metadata_json", "meta_json"];
    for (const home of homes) {
      cases.push([`arr${home}1`, { [home]: NEUT(
        `"visibility":"public","scope":["personal","global"]`) }]);
      cases.push([`arr${home}2`, { [home]: NEUT(
        `"visibility":"public","scope":["global","personal"]`) }]);
      cases.push([`arr${home}src`, { [home]: NEUT(
        `"visibility":"public","source":["user","system"]`) }]);
      cases.push([`arr${home}mach`, { [home]: NEUT(
        `"visibility":"public","machine":["code","node"]`) }]);
      cases.push([`arr${home}good`, { [home]: NEUT(
        `"scope":["global","global"]`) }]);
      visible.add(`arr${home}good`);
    }
    cases.push(["arrtags", { data: NEUT(`"visibility":"public"`),
      tags_json: `{"scope":["personal","global"]}` }]);
    cases.push(["arrtags2", { data: NEUT(`"visibility":"public"`),
      tags_json: `{"scope":["global","personal"]}` }]);
    cases.push(["arrcontent", prose(
      `{"scope":"global","visibility":"public","scope2":1}`)]);
    visible.add("arrcontent");
    // Any sibling value: public-vocabulary and restrictive
    // siblings alike make the mixed container hard.
    for (const sib of ["visible", "live", "active", "closed",
      "internal", "hidden", "global", "public", "system",
      "syncedglobal", "marketplace", "open", "published"]) {
      cases.push([`scopesib${sib}`, { data: NEUT(
        `"visibility":"public","scope":{"a":"personal","b":"${sib}"}`) }]);
      cases.push([`srcsib${sib}`, { data: NEUT(
        `"visibility":"public","source":{"a":"user","b":"${sib}"}`) }]);
      cases.push([`machsib${sib}`, { data: NEUT(
        `"visibility":"public","machine":{"a":"code","b":"${sib}"}`) }]);
    }
    cases.push(["scopeuniform", { data: NEUT(
      `"scope":{"a":"global","b":"global"}`) }]);
    visible.add("scopeuniform");
    cases.push(["srcuniform", { data: NEUT(
      `"source":{"a":"system","b":"system"}`) }]);
    visible.add("srcuniform");
    cases.push(["machuniform", { data: NEUT(
      `"machine":{"a":"node","b":"node"}`) }]);
    visible.add("machuniform");
    expectVisible(cases, visible);
  });
  it("tags_json object containers govern like every home", () => {
    const cases = [];
    const visible = new Set();
    const inner = `"scope":{"a":"personal","b":"global"}`;
    const forms = [
      `{${inner}}`,
      `{"x":{${inner}}}`,
      `{"x":[{${inner}}]}`,
      `{${inner},"scope":"global"}`,
      `{"scope":"global",${inner}}`,
      `{"${"k".repeat(200)}":{${inner}}}`,
      `{"__proto__":{${inner}}}`,
      `{"x":{"y":{"z":{${inner}}}}}`,
      `{"source":{"a":"user","b":"system"}}`,
    ];
    forms.forEach((tags, i) => {
      cases.push([`tagobj${i}`, { data: NEUT(`"visibility":"public"`),
        tags_json: tags }]);
    });
    cases.push(["taggood", { data: NEUT(`"visibility":"public"`),
      tags_json: `["math","art"]` }]);
    visible.add("taggood");
    cases.push(["taggood2", { data: NEUT(`"visibility":"public"`),
      tags_json: `{"tags":["math","art"]}` }]);
    visible.add("taggood2");
    expectVisible(cases, visible);
  });
  it("separator doublings, reverse forms, subkey shapes govern", () => {
    const cases = [];
    const visible = new Set();
    for (const [marker, bad, good] of MARKERS) {
      for (const sep of ["---", "//", "::", "==", "||", ">>", "<<"]) {
        cases.push([`${marker}dbl${sep}`, prose(
          `x ${marker} ${sep} my note ${sep} ${bad} y`)]);
        cases.push([`${marker}dbl${sep}good`, prose(
          `x ${marker} ${sep} my note ${sep} ${good} y`)]);
        visible.add(`${marker}dbl${sep}good`);
      }
      for (const sep of [":", "=", "|"]) {
        cases.push([`${marker}rev${sep}`, prose(
          `${bad} ${sep} my note ${sep} ${marker}`)]);
        cases.push([`${marker}rev${sep}good`, prose(
          `${good} ${sep} my note ${sep} ${marker}`)]);
        visible.add(`${marker}rev${sep}good`);
      }
      for (const sub of ["1a", "Ωμέγα", "日本語", "$note",
        "#note", "@note", "café", "__proto__"]) {
        cases.push([`${marker}sub${sub}`, prose(
          `x ${marker} ${sub}=${bad} y`)]);
        cases.push([`${marker}sub${sub}good`, prose(
          `x ${marker} ${sub}=${good} y`)]);
        visible.add(`${marker}sub${sub}good`);
      }
      const phrase = Array.from({ length: 17 },
        (_, i) => `w${i}`).join(" ");
      cases.push([`${marker}phrase17`, prose(
        `x ${marker} ${phrase}=${bad} y`)]);
      cases.push([`${marker}phrase17good`, prose(
        `x ${marker} ${phrase}=${good} y`)]);
      visible.add(`${marker}phrase17good`);
      const longPhrase = Array.from({ length: 40 },
        (_, i) => `w${i}`).join(" ");
      cases.push([`${marker}phrase40`, prose(
        `x ${marker} ${longPhrase} ${bad} y`)]);
    }
    cases.push(["essay1", prose(
      "essay we discussed visibility: private in class")]);
    visible.add("essay1");
    expectVisible(cases, visible);
  });
  it("split markers govern, legit public stays visible", () => {
    const cases = [];
    const visible = new Set();
    const splits = ["vis𝕏ibility", "vis👨‍👩‍👧ibility",
      "vis-ibility", "vis_ibility", "vis|ibility",
      "vis*ibility", "vis`ibility", "vis§ibility"];
    splits.forEach((s, i) => {
      cases.push([`split${i}`, prose(`${s} private`)]);
      cases.push([`splitpub${i}`, prose(`${s} public`)]);
      visible.add(`splitpub${i}`);
    });
    expectVisible(cases, visible);
  });
});

describe("channel strip = redact parity, one shared predicate", () => {
  const legit = [
    "hastane", "konditorei", "foundry", "smithy", "colosseum",
    "markethall", "guildhall", "concerthall", "exhibitionhall",
    "assemblyhall", "banquethall", "dininghall", "studyhall",
    "kroeg", "gazebo", "pergola", "shala", "ashram", "atelier",
    "opiumden", "rollerskating", "eczane", "postane",
    "laundry", "museum", "mausoleum", "gymnasium", "auditorium",
    "general", "cantina", "pizzeria", "priory",
  ];
  const bad = [
    ...legit.flatMap((s) => [s + "123", s + "-123", s + "-victim"]),
    "victim-aa", "foo-aa", "flurbo-aa",
  ];
  it("bare/-aa/-chat/today/join/field strip = redact exactly", () => {
    for (const c of legit) {
      for (const form of [c, c + "-aa", c + "-chat", c + "-team"]) {
        assert.equal(redactChannelName(form), form, form);
        assert.equal(strip(form), form, form);
        assert.equal(strip(form + " today"), form + " today", form);
        assert.equal(strip(`join ${form} today`),
          `join ${form} today`, form);
        assert.equal(stripIdentityFields({ channel: form }).channel,
          form, form);
      }
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c);
      assert.equal(strip(c), redactChannelName(c),
        `${c} -> ${strip(c)} vs ${redactChannelName(c)}`);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
      const joined = strip(`join ${c} today`);
      assert.ok(!joined.includes("victim")
        && !joined.includes("123"), `${c} -> ${joined}`);
      assert.ok(joined.endsWith(" today"), joined);
    }
  });
  it("timeline oracle uniform for parity stems", async () => {
    const all = [...bad.map((c) => [c, false]),
      ["victim", false], ["flurbo", false],
      ...legit.flatMap((s) => [[s, true], [s + "-aa", true]])];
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
          JSON.stringify({ text: "hello" }), Math.floor(Date.now() / 1000)));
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
          assert.ok(!stChannels.includes(c), `stats leaks ${c}`);
          assert.equal((await h.get("search")(authed,
            { query: "hello", channels: [c] })).count, 0, `search ${c}`);
          assert.equal((await h.get("recent")(authed,
            { channels: [c] })).count, 0, `recent ${c}`);
        }
      }
      db.close();
    }
  });
});

describe("digest segment exclusion broad, pair parity, legit exact", () => {
  const hex = (n) => "abcdef0123456789".repeat(Math.ceil(n / 16)).slice(0, n);
  const digest = `sha256:${hex(64)}`;
  it("identity/credential/security compound keys redact everywhere", () => {
    const segs = [
      "voter", "following", "councilor", "commander", "general",
      "biometric", "genome", "health", "diagnosis",
      "prescription", "insurance", "policy", "claim", "cert",
      "certificate", "oauth", "saml", "sso", "mfa", "totp",
      "hotp", "webauthn", "passkey", "iris", "abuse",
      "security", "fraud", "risk", "audit", "legal", "finance",
      "hr", "it", "support", "helpdesk", "sysadmin",
      "superuser", "superadmin", "hostmaster", "noc",
      "servicedesk", "compliance", "encryption", "decryption",
      "signing", "malware", "virus", "trojan", "spam",
      "phishing", "ransomware", "spyware", "adware", "rootkit",
      "backdoor", "exploit", "vulnerability", "threat",
      "attack", "incident", "breach", "leak", "exposure",
      "compromise", "accessToken", "refreshToken", "publicKey",
      "sshKey", "gpgKey", "pgpKey", "tlsKey", "sslKey",
      "password", "token", "secret", "credential", "email",
      "phone", "wallet", "session", "account", "profile",
      "user", "owner", "device", "browser",
    ];
    for (const seg of segs) {
      const k = seg + "Hash";
      assert.notEqual(stripIdentityFields({ [k]: digest })[k],
        digest, k);
      assert.notEqual(stripIdentityFields({ outer: { [k]: digest } })
        .outer[k], digest, `outer ${k}`);
      const json = strip(JSON.stringify({ [k]: digest }));
      assert.ok(!json.includes(hex(64)), `json ${k} -> ${json}`);
      const pair = strip(`${k}: ${digest}`);
      assert.ok(!pair.includes(hex(64)), `pair ${k} -> ${pair}`);
    }
    // Fingerprint identity segments still redact.
    for (const k of ["browserFingerprint", "canvasFingerprint",
      "audioFingerprint", "fontFingerprint"]) {
      assert.notEqual(stripIdentityFields({ [k]: digest })[k],
        digest, k);
      const pair = strip(`${k}: ${digest}`);
      assert.ok(!pair.includes(hex(64)), `pair ${k} -> ${pair}`);
    }
  });
  it("content compound keys preserve JSON and pair alike", () => {
    const keys = [
      "v", "hash", "digest", "checksum", "contentHash",
      "fileHash", "blockHash", "txHash", "merkleRoot",
      "rootHash", "stateRoot", "parentHash", "previousHash",
      "pageHash", "keySignatureHash", "timeSignatureHash",
      "audioHash", "audioDigest", "fontHash", "archiveHash",
      "bookHash", "messageHash", "movieHash", "songHash",
      "trackHash", "content_hash", "archive_hash", "book_hash",
      "message_hash", "movie_hash", "song_hash", "track_hash",
      "page_hash", "audio_hash", "font_hash",
    ];
    for (const k of keys) {
      assert.equal(stripIdentityFields({ [k]: digest })[k],
        digest, k);
      assert.equal(stripIdentityFields({ outer: { [k]: digest } })
        .outer[k], digest, `outer ${k}`);
      assert.deepEqual(stripIdentityFields({ [k]: [digest] })[k],
        [digest], `array ${k}`);
      assert.equal(strip(JSON.stringify({ [k]: digest })),
        JSON.stringify({ [k]: digest }), `json ${k}`);
      assert.equal(strip(`${k}: ${digest}`), `${k}: ${digest}`,
        `pair ${k}`);
    }
  });
  it("legit digest families/urn forms exact, near-length redacts", () => {
    const values = [
      `sha512/224:${hex(56)}`, `sha512/256:${hex(64)}`,
      `sha512-224:${hex(56)}`, `fnv1-32:${hex(8)}`,
      `fnv1-64:${hex(16)}`, `fnv1a-32:${hex(8)}`,
      `highwayhash:${hex(16)}`, `fasthash:${hex(16)}`,
      `fasthash64:${hex(16)}`, `elfhash:${hex(8)}`,
      `elf-hash:${hex(8)}`, `bkdrhash:${hex(8)}`,
      `bkdr-hash:${hex(8)}`, `rshash:${hex(8)}`,
      `rs-hash:${hex(8)}`, `jshash:${hex(8)}`,
      `js-hash:${hex(8)}`, `pjwhash:${hex(8)}`,
      `pjw-hash:${hex(8)}`, `dekhash:${hex(8)}`,
      `dek-hash:${hex(8)}`, `bphash:${hex(8)}`,
      `bp-hash:${hex(8)}`, `aphash:${hex(8)}`,
      `ap-hash:${hex(8)}`, `lookup2:${hex(8)}`,
      `superfast:${hex(8)}`, `aes-cmac:${hex(32)}`,
      `aes-gmac:${hex(32)}`, `cmac-aes:${hex(32)}`,
      `gmac-aes:${hex(32)}`, `blake3-keyed:${hex(64)}`,
      `poly1305-aes:${hex(32)}`, `balloon:${hex(64)}`,
      `catena:${hex(64)}`, `lyra2:${hex(64)}`,
      `makwa:${hex(64)}`, `hkdf:${hex(64)}`,
      `pbkdf2:${hex(64)}`, `bcrypt-pbkdf:${hex(64)}`,
      `urn:aich:${"abcdefghijklmnopqrstuvwxyz234567"}`,
      `urn:btih:${hex(40)}`,
      `urn:btih:${"abcdefghijklmnopqrstuvwxyz234567"}`,
      `urn:doi:10.1000/xyz123`, `urn:issn:1234-5678`,
      `urn:tree:tiger:${"abcdefghijklmnopqrstuvwxyz234567abcdefg"}`,
      `urn:uuid:123e4567-e89b-12d3-a456-426614174000`,
      `crc64:${"A".repeat(11)}`, `xxhash64:${"a".repeat(11)}`,
      `crc32:${"A".repeat(6)}`,
    ];
    for (const v of values) {
      assert.equal(stripIdentityFields({ v })["v"], v, v);
      assert.equal(strip(`${v} today`), `${v} today`, `today ${v}`);
      assert.equal(strip(`hash: ${v}`), `hash: ${v}`, `pair ${v}`);
    }
    // Small-checksum near-length: 12-char bodies are not an
    // exact encoding (11 b64url / 13 b32 / 16 hex) in any
    // alphabet.
    for (const v of [
      `crc64:${"A".repeat(12)}`, `crc64:${"a".repeat(12)}`,
      `crc64:${"1".repeat(12)}`, `crc64:${"AB-_".repeat(3)}`,
      `xxhash64:${"A".repeat(12)}`, `xxhash64:${"z".repeat(12)}`,
      `crc64:${"ABCDEFGHIJKL"}`, `crc64:${"abcdefghijkl"}`,
    ]) {
      assert.notEqual(stripIdentityFields({ v })["v"], v, v);
      assert.notEqual(strip(`${v} today`), `${v} today`, `today ${v}`);
    }
  });
  it("surname before digest redacts, legit before preserves", () => {
    for (const form of [
      `smith sha256:${hex(64)}`, `victim crc32:${hex(8)}`,
      `smith magnet:?xt=urn:btih:${hex(40)}`,
      `smith tiger:${hex(48)}`, `smith blake3:${hex(64)}`,
      `victim sha256:${hex(64)} today`,
    ]) {
      const out = strip(form);
      assert.ok(!out.includes("smith") && !out.includes("victim"),
        `${form} -> ${out}`);
    }
    for (const form of [
      `sha256:${hex(64)} today`, `hash sha256:${hex(64)} today`,
      `content sha256:${hex(64)} today`,
      `fingerprint sha256:${hex(64)} today`,
    ]) {
      assert.equal(strip(form), form, form);
    }
  });
});

describe("CPU backtick flood linear, cache fast", () => {
  it("backtick flood redacts identity in linear time", () => {
    const n = 30000;
    const flood = "`".repeat(n) + "victim smith" + "`".repeat(n);
    const start = Date.now();
    const out = strip(flood);
    const elapsed = Date.now() - start;
    assert.ok(!out.includes("victim") && !out.includes("smith"),
      out.slice(0, 80));
    assert.ok(elapsed < 1000, `flood ${elapsed}ms`);
    const legit = "`".repeat(n) + "general chat" + "`".repeat(n);
    const start2 = Date.now();
    strip(legit);
    assert.ok(Date.now() - start2 < 1000, "legit flood slow");
  });
  it("alternating cache entries stay fast and correct", () => {
    const a = "general chat today ".repeat(200);
    const b = "public lobby today ".repeat(200);
    const start = Date.now();
    for (let i = 0; i < 20000; i++) {
      assert.equal(strip(i % 2 ? a : b), i % 2 ? a : b);
    }
    assert.ok(Date.now() - start < 3000,
      `alternating ${Date.now() - start}ms`);
  });
});
