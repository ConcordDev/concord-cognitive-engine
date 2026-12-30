// MCP re-audit 27 fix pins: surname emperor/general/mom
// tranche + plural/possessive/camel/hyphen/underscore and
// generic exact-shape heads, legit office-today preserved;
// channel cantina tranche + generic unknown stems
// strip=redactChannelName={channel}=join=timeline, legit
// bare/-aa/-chat/-team/today preserved; unicode separator
// and invisible alphabets by general category (P/S/M/Lm/
// Cf/Co/noncharacters, astral included) across strip,
// redact, marker, blank-bracket paths, essay discussed
// preserved; subkeys __proto__/constructor/long-alpha/
// space/pipe-eq parity JSON and prose, pair-array; blank
// bracket separator mids; legit digest algorithm/encoding
// generalization exact-form only.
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

describe("surname heads emperor/general/mom tranche + morphology", () => {
  const heads = [
    "archpriest", "suffragan", "emperor", "empress", "sultan", "sultana",
    "baron", "baroness", "knight", "lord", "lady", "general", "major",
    "sniper", "medic", "principal", "recruiter", "mom", "dad",
    "grandson", "granddaughter", "jockey", "conductor",
    "softwareengineer", "socialworker", "bestfriend", "crownprince",
    "lieutenantcolonel", "chiefjustice", "tsar", "tsarina", "kaiser",
    "shogun", "samurai", "caliph", "vizier", "pasha", "sheikh", "emir",
    "raja", "maharaja", "nawab", "khan", "archduke", "archduchess",
    "count", "countess", "viscount", "marquess", "earl", "thane",
    "sovereign", "monarch", "regent", "dame", "squire", "herald",
    "jester", "minstrel", "troubadour", "bard", "druid", "private",
    "gunner", "rifleman", "marksman", "infantryman", "cavalryman",
    "artilleryman", "paratrooper", "commando", "mercenary", "warrior",
    "gladiator", "centurion", "legionary", "hoplite", "viking",
    "berserker", "paladin", "crusader", "templar", "assassin",
    "spy", "agent", "operative", "informer", "defector",
    "magistrate", "chancellor", "premier", "dictator", "tyrant",
    "despot", "autocrat", "oligarch", "aristocrat", "noble",
    "commoner", "peasant", "serf", "vassal", "landowner",
    "shareholder", "stakeholder", "bondholder", "policyholder",
    "accountant", "bookkeeper", "cashier", "teller",
    "grandchild", "grandnephew", "grandniece", "stepmom", "stepdad",
    "godson", "goddaughter", "fosterchild", "playmate", "schoolmate",
    "workmate", "teammate", "roommate", "housemate", "soulmate",
    "lifeguard", "bodyguard", "securityguard", "bouncer",
    "goalkeeper", "striker", "midfielder", "defender", "sprinter",
    "marathoner", "weightlifter", "bodybuilder", "gymnast",
    "violinist", "cellist", "pianist", "guitarist", "drummer",
    "saxophonist", "trumpeter", "flutist", "harpist", "organist",
    "dataengineer", "devopsengineer", "productdesigner",
    "uxresearcher", "contentstrategist", "growthmarketer",
    "chiefexecutive", "chieftechnologyofficer", "vicepresident",
    "deputydirector", "assistantmanager", "generalmanager",
    "headteacher", "headnurse", "chiefsurgeon", "chiefinspector",
    "crownprincess", "grandduke", "grandduchess", "princeconsort",
    "queenconsort", "kingconsort", "dowager", "pretender",
    "usurper", "conqueror", "liberator", "emancipator",
  ];
  it("every head form redacts victim and smith, legit preserved", () => {
    for (const h of heads) {
      for (const form of [`${h}: victim smith`, `${h} victim smith`,
        `${h} - victim smith`, `${h} | victim smith`,
        `${h}：victim smith`, `${h}2: victim smith`,
        `[${h}] victim smith`, `${h}✂victim smith`]) {
        const out = strip(form);
        assert.ok(!out.includes("victim") && !out.includes("smith"),
          `${form} -> ${out}`);
      }
      assert.equal(strip(`${h} office today`), `${h} office today`, h);
    }
  });
  it("plurals, possessives, camel, hyphen, underscore redact whole", () => {
    const forms = [
      "emperors: victim smith", "empresses: victim smith",
      "sultans: victim smith", "barons: victim smith",
      "baronesses: victim smith", "knights: victim smith",
      "lords: victim smith", "ladies: victim smith",
      "generals: victim smith", "majors: victim smith",
      "snipers: victim smith", "medics: victim smith",
      "principals: victim smith", "recruiters: victim smith",
      "moms: victim smith", "dads: victim smith",
      "grandsons: victim smith", "granddaughters: victim smith",
      "jockeys: victim smith",
      "emperor's victim smith", "sultan's victim smith",
      "baron's victim smith", "general's victim smith",
      "mom's victim smith",
      "CrownPrince: victim smith", "LieutenantColonel: victim smith",
      "ChiefJustice: victim smith", "SocialWorker: victim smith",
      "SoftwareEngineer: victim smith", "BestFriend: victim smith",
      "social-worker: victim smith", "crown_prince: victim smith",
      "software-engineer: victim smith",
      "lieutenant_colonel: victim smith",
      "chief-justice victim smith",
    ];
    for (const form of forms) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${form} -> ${out}`);
    }
    assert.equal(strip("social-worker office today"),
      "social-worker office today");
    assert.equal(strip("CrownPrince office today"),
      "CrownPrince office today");
  });
  it("generic exact-shape unknown head redacts, essay heads preserved", () => {
    for (const form of ["flurbo: victim smith", "flurbo victim smith",
      "flurbo - victim smith", "flurbo | victim smith",
      "[flurbo] victim smith", "flurbo2: victim smith",
      "cantina: victim smith", "bar: victim smith",
      "team: victim smith", "private: victim smith"]) {
      const out = strip(form);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${form} -> ${out}`);
    }
    assert.equal(strip("note: hello world today"), "note: hello world today");
    assert.equal(strip("chapter: the quick brown fox"),
      "chapter: the quick brown fox");
    assert.equal(strip("general office today"), "general office today");
    assert.equal(strip("general chat today"), "general chat today");
  });
});

describe("channel cantina tranche + generic unknown stems", () => {
  const stems = [
    "cantina", "brasserie", "trattoria", "osteria", "taverna",
    "izakaya", "speakeasy", "canteen", "messhall", "vault",
    "archive", "darkroom", "makerspace", "gatehouse", "orphanage",
    "nursinghome", "shoppingmall", "supermarket", "drugstore",
    "pharmacy", "auctionhouse", "conventioncenter", "skyscraper",
    "brownstone", "halfwayhouse", "nationalpark", "amphitheater",
    "ballroom", "swimmingpool", "boardwalk", "shipyard", "scrapyard",
    "carwash", "dealership",
  ];
  const unknownStems = ["flurbo", "zqxplace", "unknownstem"];
  const comp = "smith-" + "jones-".repeat(30) + "brown";
  const bad = [
    ...[...stems, ...unknownStems].flatMap((s) => [s + "123", s + "-123", s + "-victim",
      s + "✂123", s + "$123", s + "-iv", s + "iv"]),
    "cantina-chat-" + comp, "cantina-" + comp,
    "flurbo-chat-" + comp, "flurbo-" + comp,
    // Short-code bucket is stem-gated: an unknown/name first
    // segment + aa redacts whole, a place stem + aa legit.
    "flurbo-aa", "zqxplace-aa", "unknownstem-aa",
    "victim-aa", "foo-aa",
  ];
  const legit = [...stems, "cantina-aa", "cantina-chat",
    "cantina-team", "flurbo-chat", "flurbo-team",
    "general-aa", "general¡aa", "general⠁aa"];
  it("strip = redact exactly, field redacted, legit + today preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(strip(c), c, c);
      assert.equal(strip(c + " today"), c + " today", c);
      assert.equal(stripIdentityFields({ channel: c }).channel, c, c);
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
    assert.equal(strip("cantina-victim today"), "cantina-victim today");
    assert.equal(strip("cantina today"), "cantina today");
    assert.equal(strip("join cantina today"), "join cantina today");
    assert.equal(strip("join cantina-aa today"), "join cantina-aa today");
    // Bare unknown/name channel redacts in redact/field/
    // timeline oracles; bare prose word strip preserves.
    for (const c of [...unknownStems, "victim", "foo"]) {
      assert.equal(redactChannelName(c), "[redacted]", c);
      assert.equal(stripIdentityFields({ channel: c }).channel,
        "[redacted]", c);
    }
  });
  it("timeline oracle uniform for cantina + legit", async () => {
    const now = Math.floor(Date.now() / 1000);
    const all = [...bad.map((c) => [c, false]),
      ...[...unknownStems, "victim", "foo"].map((c) => [c, false]),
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

describe("unicode category separators/invisibles govern, legit preserved", () => {
  // One sample per audited range family: P, S, M, Lm, Cf, Co,
  // noncharacters, astral script punctuation/symbols/combining.
  const seps = [
    "¡", "‘", "’", "“", "”", ";", "·", "՚", "՜", "։", "֊",
    "־", "؉", "؊", "܀", "߸", "।", "॥", "༄", "༅", "၊", "။",
    "።", "፨", "᠀", "᠊", "᛫", "᛬", "។", "ៗ", "⁽", "⁾", "₍", "₎",
    "⳹", "⵰", "꘍", "꛲", "꡴", "︐", "︑", "﹐", "﹑", "﹒", "﹓",
    "\u{10100}", "\u{1039f}", "\u{10a50}", "\u{11047}", "\u{11140}",
    "\u{1144b}", "\u{115c1}", "\u{11660}", "\u{11a3f}", "\u{11b00}",
    "\u{11c41}", "\u{11f43}", "\u{12470}", "\u{16a6e}", "\u{16b37}",
    "\u{1da87}", "\u{1e95e}",
    "˂", "˃", "˄", "˅", "˒", "˓", "˔", "˕", "˖", "˗",
    "⁺", "⁻", "⁼", "₊", "₋", "₌", "₠", "₡", "⠁", "⣿", "⸀",
    "⹀", "⺀", "⺁", "⺂", "⺃", "⻀", "⻁", "⻂", "⻃", "⻄",
    "⿰", "⿱", "⿲", "〿", "䷀", "䷿", "꒐", "꒑", "꒒", "꒓",
    "\u{1cc00}", "\u{1cc01}", "\u{1cd00}", "\u{1d000}", "\u{1d100}",
    "\u{1d200}", "\u{1d300}", "\u{1d360}", "\u{1d800}", "\u{1d900}",
    "\u{1eef0}", "\u{1eef1}",
    "\u102b", "\u17b6", "\u1a17", "\u2de0", "\ua8e0", "\ufb1e",
    "\u{101fd}", "\u{102e0}", "\u{10376}", "\u{10a01}", "\u{11000}",
    "\u{11100}", "\u{1122c}", "\u{11300}", "\u{11435}", "\u{115af}",
    "\u{11630}", "\u{1171d}", "\u{1182c}", "\u{11930}", "\u{11a01}",
    "\u{11b60}", "\u{11c2f}", "\u{11d31}", "\u{11ef3}", "\u{13440}",
    "\u{1611e}", "\u{16af0}", "\u{16f4f}", "\u{1bc9d}", "\u{1cf00}",
    "\u{1d17b}", "\u{1d185}", "\u{1d1aa}", "\u{1d242}", "\u{1da00}",
    "\u{1e000}", "\u{1e130}", "\u{1e2ec}", "\u{1e4ec}", "\u{1e944}",
    "ₐ", "ʰ", "ˠ", "ʲ", "ʳ", "ʴ", "ʵ", "ʶ", "ʷ", "ʸ", "ʹ",
    "ₑ", "ₒ", "ₓ", "ₔ", "ₕ", "ₖ", "ₗ", "ₘ", "ₙ", "ₚ", "ₛ", "ₜ",
    "ﬀ",
    "\u0600", "\u0601", "\u0605", "\u06dd", "\u070f", "\u0890",
    "\u0891", "\u08e2", "\u{110bd}", "\u{110cd}",
    "\ue000", "\ue001", "\uf8ff", "\u{f0000}", "\u{ffffd}",
    "\u{100000}", "\u{10fffd}", "\ufffe", "\uffff",
    "\"", "'", ")", ",", "[", "]", "{", "}",
  ];
  it("owner/beadle/join forms redact, general<sep>aa legit, parity", () => {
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
  it("marker direct/split forms govern, essay discussed visible", () => {
    const cases = [];
    const visible = new Set();
    seps.forEach((x, i) => {
      cases.push([`direct${i}`, prose(`visibility${x}private`)]);
      cases.push([`directpub${i}`, prose(`visibility${x}public`)]);
      visible.add(`directpub${i}`);
    });
    for (const x of ["ₐ", "ʰ", "ﬀ", "`", "<", ">", "~", "¡", "⠁",
      "\u0600", "\ue000"]) {
      cases.push([`split${x}`, prose(`vis${x}ibility:private`)]);
      cases.push([`splitpub${x}`, prose(`vis${x}ibility:public`)]);
      visible.add(`splitpub${x}`);
    }
    cases.push(["essay", prose("visibility¡private discussed")]);
    visible.add("essay");
    cases.push(["essay2", prose("zephyr essay visibility¡private discussed")]);
    visible.add("essay2");
    expectVisible(cases, visible);
  });
});

describe("subkeys proto/constructor/long/space/pipe-eq parity", () => {
  it("JSON subkeys govern both directions, no pollution", () => {
    const cases = [];
    const visible = new Set();
    const subs = ["__proto__", "constructor", "a".repeat(257),
      "a".repeat(512), "a".repeat(1024), "note".repeat(100),
      "my note", "my-note", "café", "α", "ключ"];
    for (const [marker, bad, good] of MARKERS) {
      subs.forEach((sub, i) => {
        cases.push([`${marker}bad${i}`,
          { data: NEUT(`"${marker}":{"${sub}":"${bad}"}`) }]);
        cases.push([`${marker}good${i}`,
          { data: NEUT(`"${marker}":{"${sub}":"${good}"}`) }]);
        visible.add(`${marker}good${i}`);
        cases.push([`${marker}metabad${i}`,
          { metadata_json: NEUT(`"${marker}":{"${sub}":"${bad}"}`) }]);
        cases.push([`${marker}metagood${i}`,
          { metadata_json: NEUT(`"${marker}":{"${sub}":"${good}"}`) }]);
        visible.add(`${marker}metagood${i}`);
      });
    }
    cases.push(["pairbad", { data: NEUT(`"visibility":[["note","private"]]`) }]);
    cases.push(["pairgood", { data: NEUT(`"visibility":[["note","public"]]`) }]);
    visible.add("pairgood");
    expectVisible(cases, visible);
    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.polluted, undefined);
    const stripped = stripIdentityFields(
      JSON.parse(`{"__proto__":{"polluted":"x"},"v":"hello"}`));
    assert.equal({}.polluted, undefined);
    assert.equal(stripped.v, "hello");
  });
  it("prose subkeys govern both directions", () => {
    const cases = [];
    const visible = new Set();
    const long = "a".repeat(257);
    const long512 = "a".repeat(512);
    for (const [marker, bad, good] of MARKERS) {
      const forms = [
        (v) => `${marker} my note=${v}`,
        (v) => `${marker} my note ${v}`,
        (v) => `${marker} +my note=${v}`,
        (v) => `${marker} [my note]=${v}`,
        (v) => `${marker} (my note)=${v}`,
        (v) => `${marker} {my note}=${v}`,
        (v) => `a|${marker}|my note=${v}`,
        (v) => `${marker}:\n  my note: ${v}`,
        (v) => `${marker} my note: ${v}`,
        (v) => `${marker} ${long}=${v}`,
        (v) => `${marker} ${long} ${v}`,
        (v) => `${marker} +${long}=${v}`,
        (v) => `${marker} [${long}]=${v}`,
        (v) => `${marker} (${long})=${v}`,
        (v) => `${marker} {${long}}=${v}`,
        (v) => `a|${marker}|${long}=${v}`,
        (v) => `${marker}:\n  ${long}: ${v}`,
        (v) => `${marker} ${long}: ${v}`,
        (v) => `${marker} ${long512}=${v}`,
        (v) => `${marker}.${long512}=${v}`,
        (v) => `${marker}-${long512}=${v}`,
        (v) => `${marker}/${long512}=${v}`,
        (v) => `${marker}_${long512}=${v}`,
        (v) => `a|${marker}|α=${v}`,
        (v) => `a|${marker}|ключ=${v}`,
        (v) => `a|${marker}|my-note=${v}`,
        (v) => `a|${marker}|__proto__=${v}`,
        (v) => `a|${marker}|café=${v}`,
        (v) => `a|${marker}|ｎｏｔｅ=${v}`,
        (v) => `a|${marker}|𝐧𝐨𝐭𝐞=${v}`,
      ];
      forms.forEach((form, i) => {
        cases.push([`${marker}bad${i}`, prose(form(bad))]);
        cases.push([`${marker}good${i}`, prose(form(good))]);
        visible.add(`${marker}good${i}`);
      });
    }
    expectVisible(cases, visible);
  });
});

describe("blank bracket separator mids govern, legit preserved", () => {
  it("blank-line mid forms both directions", () => {
    const mids = ["¡", "‘", "’", "“", "”", "।", "॥", "։", "⠁",
      "⣿", "䷀", "䷿", "\ue000", "\ufffe", "⁺", "ˠ", "︐",
      "\u{1d11e}", "\u{1d122}", "\u{1d300}", "\u{1cc00}", "\u{1cd00}",
      "\u{1d000}", "\u{1d100}", "\u{1d200}", "\u{1d360}", "\u{1d800}",
      "\u{13440}", "\u{1d17b}", "\u102b", "\u17b6", "\u1a17",
      "\u2de0", "\ua8e0", "\u{11000}", "\u{11300}", "\u{11a01}",
      "\u0600", "\u0605", "\u06dd", "\u070f", "\u0890", "\u08e2",
      "\u{110bd}", "ₐ", "ʰ", "ﬀ"];
    const cases = [];
    const visible = new Set();
    mids.forEach((x, i) => {
      cases.push([`gtbad${i}`, prose(`visibility\n\n${x}>private`)]);
      cases.push([`gtgood${i}`, prose(`visibility\n\n${x}>public`)]);
      visible.add(`gtgood${i}`);
      cases.push([`bad${i}`, prose(`visibility\n\n${x}private`)]);
      cases.push([`good${i}`, prose(`visibility\n\n${x}public`)]);
      visible.add(`good${i}`);
    });
    expectVisible(cases, visible);
  });
});

describe("legit digest generalization exact-form only", () => {
  const hex = (n) => "abcdef0123456789".repeat(Math.ceil(n / 16)).slice(0, n);
  const b64 = (n) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    .repeat(Math.ceil(n / 64)).slice(0, n);
  const uuid = "550e8400-e29b-41d4-a716-446655440000";
  const cid = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
  const values = [
    `crc32c:${hex(8)}`, `crc-32c:${hex(8)}`, `crc64:${hex(16)}`,
    `crc64-ecma:${hex(16)}`, `crc16:${hex(4)}`, `crc8:${hex(2)}`,
    `xxh32:${hex(8)}`, `xxh64:${hex(16)}`, `xxh128:${hex(32)}`,
    `xxh3:${hex(16)}`, `xxh3-64:${hex(16)}`, `xxh3-128:${hex(32)}`,
    `murmurhash3:${hex(8)}`, `murmurhash:${hex(8)}`,
    `highwayhash:${hex(16)}`, `metrohash64:${hex(16)}`,
    `metrohash128:${hex(32)}`, `spookyhash:${hex(32)}`,
    `spookyhash128:${hex(32)}`, `seahash:${hex(16)}`,
    `ahash:${hex(16)}`, `fxhash:${hex(16)}`, `t1ha:${hex(16)}`,
    `t1ha2:${hex(16)}`, `keccak224:${hex(56)}`,
    `keccak384:${hex(96)}`, `keccak512:${hex(128)}`,
    `sha512-224:${hex(56)}`, `sha512-256:${hex(64)}`,
    `sha512256:${hex(64)}`, `urn:sha256:${hex(64)}`,
    `sha256://${hex(64)}`, `git:${hex(40)}`, `commit:${hex(40)}`,
    `blake2b-384:${hex(96)}`, `blake3-256:${hex(64)}`,
    `turboshake128:${hex(32)}`, `turboshake256:${hex(64)}`,
    `kangarootwelve:${hex(64)}`, `parallelhash256:${hex(64)}`,
    `cshake256:${hex(64)}`, `kmac256:${hex(64)}`,
    `md5:${b64(22)}==`, `sha1:${b64(27)}=`, `sha256:${b64(43)}=`,
    `sha512:${b64(86)}==`, `blake3:${b64(43)}=`,
    `SHA512:${b64(86)}==`, `SHA1:${b64(27)}=`, `MD5:${b64(22)}==`,
    `ipfs://${cid}/file.txt`, `/ipfs/${cid}/file.txt`,
    `dweb:/ipfs/${cid}`, hex(4), hex(6),
    `fnv-1a:${hex(8)}`, `fnv_1a:${hex(8)}`, `fnv1a-64:${hex(16)}`,
    `sha224:${hex(56)}`, `sha384:${hex(96)}`, `sha512:${hex(128)}`,
    `sha-1:${hex(40)}`, `sha_256:${hex(64)}`, `SHA-256:${hex(64)}`,
    `blake2b512:${hex(128)}`, `blake2s256:${hex(64)}`,
    `sha512-${b64(86)}==`,
  ];
  const keys = ["v", "hash", "digest", "checksum", "fingerprint",
    "crc32c", "crc64", "crc16", "crc8", "xxh3", "xxh64", "xxh128",
    "murmurhash3", "highwayhash", "metrohash", "spookyhash",
    "seahash", "ahash", "fxhash", "t1ha", "keccak512", "sha224",
    "sha384", "sha512"];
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
        assert.equal(strip(`${v} today`), `${v} today`, `today ${v}`);
      }
    }
  });
  it("uuid/ulid/guid/oid/cid/fingerprint forms preserved", () => {
    const ulid = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    for (const [k, v] of [["uuid", uuid], ["ulid", ulid],
      ["guid", uuid], ["oid", uuid], ["fingerprint", uuid],
      ["cid", uuid], ["fingerprint", cid], ["fingerprint", hex(40)],
      ["fingerprint", `"${hex(32)}"`]]) {
      assert.equal(stripIdentityFields({ [k]: v })[k], v, `${k} ${v}`);
    }
    for (const tail of [uuid, cid, hex(40), `"${hex(32)}"`,
      `crc32:${hex(8)}`]) {
      const out = strip(`fingerprint ${tail} smith`);
      assert.ok(!out.includes("smith"), `fingerprint ${tail} -> ${out}`);
      assert.equal(strip(`fingerprint ${tail} today`),
        `fingerprint ${tail} today`);
    }
  });
  it("tail/short/mismatch/owner-key forms still redact", () => {
    for (const [k, v] of [
      ["owner", `sha256:${hex(64)}`], ["owner", `crc32c:${hex(8)}`],
      ["v", `sha256:${hex(32)}`], ["v", `sha256:${hex(63)}`],
      ["v", `crc32c:${hex(9)}`], ["v", `md5:${hex(64)}`],
      ["hash", `sha512:${hex(64)}`],
    ]) {
      assert.notEqual(stripIdentityFields({ [k]: v })[k], v, `${k} ${v}`);
    }
    const tail = strip(`sha256:${hex(64)} smith`);
    assert.ok(!tail.includes("smith") || !tail.includes(hex(64)), tail);
    assert.equal(strip("constructor.prototype.x = \"victim\"")
      .includes("victim"), false);
  });
});
