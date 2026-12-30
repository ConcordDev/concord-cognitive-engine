// MCP re-audit 31 fix pins: short -ian demonyms govern
// embedded, dotted identity head-check (legit tail never
// preserves an identity head, example.internal legit),
// unequal backtick wraps redact; punctuation generally
// as subkey/split separators (shared alphabet), subkey
// symbol prefixes and quoted/bracketed/emoji subkeys,
// legit subkey value stays visible; split markers with
// any punctuation/doubled/combining/flag separators;
// channel parity by construction for any stem (fresh
// language place stems legit bare/-aa everywhere, bad
// glued victim/aa and 3-char codes redact identically
// strip = redact, timeline uniform); digest identity
// segment vocabulary broad with credential pair keys,
// surname-before-digest punctuation/two-word forms,
// legit digest families/urn forms exact, legit word
// before a digest preserves.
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

describe("short -ian demonyms, dotted head-check, backticks", () => {
  it("indian/jovian and short demonyms govern embedded", () => {
    for (const h of ["indian", "jovian", "asian", "italian",
      "russian", "persian", "arabian", "siberian", "mongolian",
      "hawaiian", "canadian", "egyptian", "victorian"]) {
      for (const form of [`the ${h} victim smith arrived`,
        `our ${h}: victim smith spoke`,
        `${h} victim smith arrived today`,
        `the ${h}s victim smith arrived`]) {
        const out = strip(form);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${form} -> ${out}`);
      }
      assert.equal(strip(`${h} office today`), `${h} office today`, h);
    }
    for (const form of [
      "the median arrived today", "the meridian arrived today",
      "the obsidian arrived today", "the simian arrived today",
      "the avian arrived today", "the amphibian arrived today",
      "the reptilian arrived today", "the mammalian arrived today",
    ]) assert.equal(strip(form), form, form);
  });
  it("dotted identity head-check, legit dotted prose preserves", () => {
    for (const form of [
      "victim.chat today", "smith.dentist today",
      "victim.lawyer today", "victim.ceo today",
      "smith.engineering today", "victim.com today",
      "victim.smith today", "jones.chat today",
      "victim.internal today", "smith.local today",
    ]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("jones"), `${form} -> ${out}`);
    }
    for (const form of [
      "example.internal today", "example.com today",
      "example.engineering today", "example.chat today",
      "example.local today", "main.php today", "file.txt today",
      "node.js today", "data.json today", "style.css today",
      "general.chat today", "u.s.a. today", "report.pdf today",
      "index.html today", "app.js today", "server.js today",
      "readme.md today", "photo.jpg today", "archive.zip today",
      "config.json today", "www.example.com today",
    ]) assert.equal(strip(form), form, form);
  });
  it("unequal backtick wraps redact, legit spans preserve", () => {
    for (const form of [
      "`victim smith`` today", "``victim smith` today",
      "`victim smith` today", "``victim smith`` today",
      "`victim smith``` today", "```victim smith` today",
    ]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${form} -> ${out}`);
    }
    for (const form of ["`general chat` today",
      "``general chat` today", "`general chat`` today"]) {
      assert.equal(strip(form), form, form);
    }
  });
});

describe("punctuation generally as subkey separators", () => {
  const seps = ["~", ";", ",", ".", "\\", "!", "?", "@", "#", "$",
    "%", "^", "&", "*", "+", "(", ")", "[", "]", "{", "}",
    "'", '"', "`", "-"];
  it("single/double/triple separators govern forward+reverse", () => {
    const cases = [];
    const visible = new Set();
    seps.forEach((sep, si) => {
      for (const n of [1, 2, 3]) {
        const s = sep.repeat(n);
        cases.push([`v${si}x${n}bad`, prose(
          `x visibility ${s} my note ${s} private y`)]);
        cases.push([`v${si}x${n}good`, prose(
          `x visibility ${s} my note ${s} public y`)]);
        visible.add(`v${si}x${n}good`);
        cases.push([`v${si}x${n}revbad`, prose(
          `private ${s} my note ${s} visibility`)]);
        cases.push([`v${si}x${n}revgood`, prose(
          `public ${s} my note ${s} visibility`)]);
        visible.add(`v${si}x${n}revgood`);
      }
    });
    for (const [marker, bad, good] of MARKERS) {
      for (const sep of seps) {
        cases.push([`${marker}s${sep}bad`, prose(
          `x ${marker} ${sep} my note ${sep} ${bad} y`)]);
        cases.push([`${marker}s${sep}good`, prose(
          `x ${marker} ${sep} my note ${sep} ${good} y`)]);
        visible.add(`${marker}s${sep}good`);
        cases.push([`${marker}s${sep}revbad`, prose(
          `${bad} ${sep} my note ${sep} ${marker}`)]);
        cases.push([`${marker}s${sep}revgood`, prose(
          `${good} ${sep} my note ${sep} ${marker}`)]);
        visible.add(`${marker}s${sep}revgood`);
      }
    }
    for (const s of ["-=-", "~-~", "; ;", "...", "|:|"]) {
      cases.push([`mix${s}bad`, prose(
        `x visibility ${s} my note ${s} private y`)]);
      cases.push([`mix${s}good`, prose(
        `x visibility ${s} my note ${s} public y`)]);
      visible.add(`mix${s}good`);
      cases.push([`mix${s}revbad`, prose(
        `private ${s} my note ${s} visibility`)]);
      cases.push([`mix${s}revgood`, prose(
        `public ${s} my note ${s} visibility`)]);
      visible.add(`mix${s}revgood`);
    }
    cases.push(["essay1", prose(
      "essay we discussed visibility: private in class")]);
    visible.add("essay1");
    expectVisible(cases, visible);
  });
  it("symbol-prefixed, quoted/bracketed, emoji subkeys govern", () => {
    const cases = [];
    const visible = new Set();
    const forms = [];
    for (const p of ["%", "~", "!", "?", "&", "*", "+", "$", "#", "@"]) {
      forms.push(`${p}note=`);
    }
    forms.push('"note"=', "'note'=", "[note]=", "(note)=",
      "{note}=", "<note>=", "`note`=", "😀note=", "note😀=",
      "😀=", "[my note]=", '"my note"=');
    forms.forEach((f, i) => {
      for (const [marker, bad, good] of MARKERS) {
        cases.push([`sub${i}${marker}bad`, prose(
          `x ${marker} ${f}${bad} y`)]);
        cases.push([`sub${i}${marker}good`, prose(
          `x ${marker} ${f}${good} y`)]);
        visible.add(`sub${i}${marker}good`);
      }
    });
    expectVisible(cases, visible);
  });
});

describe("split markers, any punctuation separator", () => {
  it("punctuation/doubled/combining/flag splits govern", () => {
    const cases = [];
    const visible = new Set();
    const splits = [
      "vis,ibility", "vis;ibility", "vis:ibility", "vis=ibility",
      "vis(ibility", "vis)ibility", "vis[ibility", "vis]ibility",
      "vis{ibility", "vis}ibility", "vis'ibility", 'vis"ibility',
      "vis.ibility", "vis!ibility", "vis?ibility", "vis@ibility",
      "vis#ibility", "vis$ibility", "vis%ibility", "vis^ibility",
      "vis&ibility", "vis+ibility", "vis~ibility", "vis\\ibility",
      "vis/ibility", "vis<ibility", "vis>ibility",
      "vis--ibility", "vis__ibility", "vis||ibility",
      "vis**ibility", "vis``ibility", "vis,,ibility",
      "vis;;ibility", "vis::ibility", "vis==ibility",
      "viséibility", "vis\u0301ibility",
      "vis🏳️‍🌈ibility", "vis🇺🇸ibility", "vis🏴‍☠️ibility",
      "vis👨‍👩‍👧ibility",
    ];
    splits.forEach((s, i) => {
      [`${s} private`, `${s}=private`,
        `${s}:private`, `x ${s} private y`].forEach((form, fi) => {
        cases.push([`split${i}f${fi}bad`, prose(form)]);
      });
      cases.push([`split${i}good`, prose(`${s} public`)]);
      visible.add(`split${i}good`);
      cases.push([`split${i}good2`, prose(`${s}=public`)]);
      visible.add(`split${i}good2`);
    });
    expectVisible(cases, visible);
  });
});

describe("channel parity by construction, any stem", () => {
  const fresh = [
    "kafeneio", "ouzeri", "maqha", "gospoda", "jadlodajnia",
    "pierogarnia", "hospoda", "pivnice", "vinarna", "kavarna",
    "csarda", "vendeglo", "sorozo", "kahvila", "baari", "krog",
    "vardshus", "gatukok", "vertshus", "vaertshus", "veitingahus",
  ];
  const legit = [...fresh, "pastane", "chatroom", "cantina",
    "general", "hastane", "pizzeria"];
  it("fresh place stems legit bare/-aa/-chat/today/join/field", () => {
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
  });
  it("bad glued victim/aa and 3-char codes strip = redact", () => {
    const bad = [
      ...legit.flatMap((s) => [s + "victim", s + "aa",
        s + "-abc", s + "-xyz", s + "-123"]),
      "victim-aa", "foo-aa", "flurbo-aa", "flurbo-abc",
      "flurbovictim", "flurboaa",
    ];
    // Separated stem-victim: whole/join redact exactly
    // like redact; bare today prose preserves (older
    // deliberate pin, cantina-victim today).
    for (const s of legit) {
      const c = s + "-victim";
      assert.equal(strip(c), redactChannelName(c), c);
      assert.equal(strip(`join ${c} today`),
        `join ${redactChannelName(c)} today`, `join ${c}`);
      assert.equal(strip(c + " today"),
        s === "chatroom" ? "chatroom-[redacted] today"
          : c + " today",
        `${c} today`);
    }
    for (const c of bad) {
      assert.notEqual(redactChannelName(c), c, c);
      assert.equal(strip(c), redactChannelName(c),
        `${c} -> ${strip(c)} vs ${redactChannelName(c)}`);
      assert.equal(strip(c + " today"),
        redactChannelName(c) + " today", `${c} today`);
      assert.equal(strip(`join ${c} today`),
        `join ${redactChannelName(c)} today`, `join ${c}`);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
    }
    // Bare unknown stem: channel contexts redact, ordinary
    // sentence prose preserves.
    assert.equal(strip("join flurbo today"), "join [redacted] today");
    assert.equal(strip("join victim today"), "join [redacted] today");
    assert.equal(strip("flurbo today"), "flurbo today");
    assert.equal(redactChannelName("flurbo"), "[redacted]");
  });
  it("timeline uniform for fresh stems and bad forms", async () => {
    const all = [
      ...legit.flatMap((s) => [[s, true], [s + "-aa", true],
        [s + "victim", false], [s + "aa", false],
        [s + "-abc", false]]),
      ["flurbo", false], ["victim", false], ["flurbo-aa", false],
    ];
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

describe("digest identity segments broad, credential pairs", () => {
  const hex = (n) => "abcdef0123456789".repeat(Math.ceil(n / 16)).slice(0, n);
  const digest = `sha256:${hex(64)}`;
  it("identity segment compound keys redact JSON and pair", () => {
    const segs = [
      "supplier", "backup", "invite", "magicLink", "license",
      "visa", "card", "income", "dental", "mental", "therapy",
      "vaccine", "genetic", "finger", "palm", "gait",
      "keystroke", "typing", "mouse", "screen", "gpu", "cpu",
      "city", "zip", "ransom", "phish", "scam", "bot",
      "captcha", "firewall", "antivirus", "quarantine",
      "sandbox", "honeypot", "decoy", "canary", "tripwire",
      "alert", "alarm", "siren", "licenseNo", "cardNo",
      "routing", "swift", "bic", "ein", "tin", "npi", "dea",
      "vin", "plate", "imsi", "iccid", "uuid", "guid",
      "vendor", "merchant", "therapist", "dentist", "symptom",
      "medication", "allergy", "ancestry", "ethnicity",
      "vehicle", "registration", "credit", "debit", "loan",
      "mortgage", "wage", "pension", "heartbeat", "sleep",
      "permit", "diploma", "employment", "occupation",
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
    for (const k of ["contentHash", "fileHash", "pageHash",
      "archiveHash", "bookHash", "messageHash"]) {
      assert.equal(stripIdentityFields({ [k]: digest })[k],
        digest, k);
      assert.equal(strip(`${k}: ${digest}`), `${k}: ${digest}`, k);
    }
  });
  it("credential pair keys redact digest value", () => {
    for (const k of ["password", "token", "secret", "apiKey",
      "credential", "privateKey", "accessToken", "auth",
      "session", "cookie", "passwd", "passphrase"]) {
      for (const form of [`${k}: ${digest}`, `${k}=${digest}`,
        `${k} ${digest}`]) {
        const out = strip(form);
        assert.ok(!out.includes(hex(64)), `${form} -> ${out}`);
      }
    }
  });
  it("surname before digest punctuation/two-word redacts", () => {
    for (const form of [
      `victim smith ${digest}`, `smith, ${digest}`,
      `smith: ${digest}`, `"smith" ${digest}`,
      `'smith' ${digest}`, `victim, smith, ${digest}`,
      `"victim smith" ${digest}`, `smith ${digest}`,
      `the smith ${digest}`, `general smith ${digest}`,
    ]) {
      const out = strip(form);
      assert.ok(!out.includes("smith") && !out.includes("victim"),
        `${form} -> ${out}`);
      assert.ok(out.includes(hex(64)), `${form} -> ${out}`);
    }
  });
  it("legit word before digest preserves", () => {
    for (const form of [
      `page ${digest}`, `general ${digest}`, `chat ${digest}`,
      `hash ${digest}`, `content ${digest}`,
      `general chat ${digest}`, `page hash ${digest}`,
      `content hash ${digest}`, `${digest} today`,
      `hash: ${digest}`, `contentHash: ${digest}`,
    ]) assert.equal(strip(form), form, form);
  });
  it("legit digest families and urn forms exact", () => {
    const b32 = "abcdefghijklmnopqrstuvwxyz234567";
    const values = [
      `has160:${hex(40)}`, `skein:${hex(64)}`,
      `skein256:${hex(32)}`, `skein512:${hex(64)}`,
      `groestl:${hex(64)}`, `groestl512:${hex(128)}`,
      `jh:${hex(64)}`, `jh512:${hex(128)}`,
      `rabinhash:${hex(16)}`, `rabinhash:${hex(32)}`,
      `sha512crypt:${hex(64)}`, `sha512crypt:${hex(128)}`,
      `sha256crypt:${hex(64)}`, `md5crypt:${hex(32)}`,
      `kmac128:${hex(32)}`, `kmac128:${hex(64)}`,
      `kmac256:${hex(64)}`, `cshake128:${hex(32)}`,
      `cshake128:${hex(64)}`, `cshake256:${hex(64)}`,
      `chacha20poly1305:${hex(32)}`,
      `xchacha20poly1305:${hex(32)}`,
      `aes-gcm:${hex(32)}`, `aes-siv:${hex(32)}`,
      `aes-ocb:${hex(32)}`, `aes-ccm:${hex(32)}`,
      `sha256:0x${hex(64)}`, `md5:0x${hex(32)}`,
      `magnet:?xt=urn:aich:${b32}`,
      `magnet:?xt=urn:tree:tiger:${b32}abcdefg`,
      `urn:aich:${b32}`, `urn:tree:tiger:${b32}abcdefg`,
      "urn:nbn:de:123", "urn:nbn:fi:fe123",
      "urn:hdl:123/abc", "urn:hdl:1234.5/abc-def",
      "urn:ark:/12345/abc", "urn:ietf:rfc:1234",
      "urn:epc:id:sgtin:123.456", "urn:gtin:12345678",
      "urn:gtin:12345678901234",
      "urn:isan:1234-5678-9abc-def0",
      "urn:lsid:example:123:456",
    ];
    for (const v of values) {
      assert.equal(stripIdentityFields({ v })["v"], v, v);
      assert.equal(strip(`${v} today`), `${v} today`, `today ${v}`);
      assert.equal(strip(`hash: ${v}`), `hash: ${v}`, `pair ${v}`);
    }
  });
});
