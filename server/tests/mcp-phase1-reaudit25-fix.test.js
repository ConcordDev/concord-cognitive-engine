// MCP re-audit 25 fix pins: CPU FEFF exponential +
// channel compound quadratic linear, surname heads
// choreographer/theologian/etc + midwife partial + legit
// anchor desk/mechanic shop preserved, channel
// saloon/clubhouse stems strip=redact + legit bare
// preserved + timeline, separators ¤§¶†‡• etc
// strip+prose govern, invisibles U+034F/061C/180E/FEFF/
// FFF0/FFF8/FFFB/1BCA/1D165 etc, subkeys alpha3+/
// bakersdozen/gross/pair/trio/doubleoh/zeroth/firstly
// parity, blank arrows bracket/return chains, legit
// sha1/md5/fingerprint digests preserved.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { stripIdentityFields, redactChannelName }
  from "../lib/mcp-public-tools.js";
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

describe("CPU FEFF exponential + channel compound quadratic", () => {
  it("FEFF/invisible runs and long compounds stay linear", () => {
    const shapes = [
      "owner: victim" + "\ufeff".repeat(16000) + "smith",
      "general" + "\ufeff".repeat(16000) + "123",
      "victim" + "\ufeff".repeat(16000) + "smith",
      "owner: victim" + "\u061c".repeat(16000) + "smith",
      "owner: victim" + "\u180e".repeat(16000) + "smith",
      "owner: victim" + "\u034f".repeat(16000) + "smith",
      "general-" + "smith-".repeat(6000) + "brown",
      "general-" + "smith-".repeat(6000) + "brown today",
      "join general-" + "smith-".repeat(6000) + "brown today",
      "join general-" + "chat-".repeat(6000) + "aa today",
      "general-aa ".repeat(4000),
      "general-victim ".repeat(4000),
    ];
    const t0 = Date.now();
    const outs = shapes.map(strip);
    const ms = Date.now() - t0;
    assert.ok(ms < 2500, `strip CPU shapes ${ms}ms`);
    for (const out of outs.slice(0, 6)) {
      assert.ok(!out.includes("victim") && !out.includes("smith")
        && !out.includes("123"), out.slice(0, 80));
    }
    assert.equal(outs[6], "general:[redacted]");
    assert.equal(outs[8], "join general:[redacted] today");
    assert.ok(outs[9].startsWith("join general-chat-"), outs[9].slice(0, 60));
    assert.ok(outs[9].endsWith(" today"), outs[9].slice(-20));
  });
});

describe("surname heads choreographer/theologian/etc, midwife", () => {
  const heads = ["choreographer", "theologian", "midwife",
    "cartographer", "calligrapher", "oceanographer",
    "seismologist", "criminologist", "pharmacologist",
    "toxicologist", "jailer", "bouncer", "haberdasher",
    "grocer", "brewer", "distiller", "vintner", "sommelier",
    "landlady", "trapper", "bodyguard", "biochemist",
    "screenwriter", "composer", "violinist", "pianist",
    "astrologer", "entomologist", "ornithologist",
    "paleontologist", "volcanologist", "glaciologist",
    "hydrologist", "climatologist", "cosmologist",
    "neuroscientist", "philologist", "etymologist",
    "psychotherapist", "chiropractor", "podiatrist",
    "optometrist", "orthodontist", "urologist",
    "nephrologist", "endocrinologist", "hematologist",
    "pulmonologist", "allergist", "farrier", "beekeeper",
    "fishmonger", "cheesemonger", "ironmonger", "pawnbroker",
    "auctioneer", "wheelwright", "millwright", "shipwright",
    "cooper", "upholsterer", "conservator", "taxidermist",
    "embalmer", "sexton", "seminarian", "televangelist",
    "exorcist", "anchorite", "mystic", "juror", "jurist",
    "litigator", "envoy", "emissary", "attache", "governess",
    "chaperone", "escort", "courtesan", "mistress", "lover",
    "bride", "groom", "bridesmaid", "groomsman", "heir",
    "heiress", "trustee", "executor", "lessor", "lessee",
    "subtenant", "lodger", "boarder", "busboy", "dishwasher",
    "chocolatier", "confectioner", "cheesemaker", "winemaker",
    "copilot", "navigator", "steward", "stewardess", "trucker",
    "cabdriver", "taxidriver", "busdriver", "deliveryman",
    "milkman", "ferryman", "boatman", "dockworker",
    "longshoreman", "stevedore", "goatherd", "cowherd",
    "herdsman", "drover", "dairyman", "milkmaid", "farmhand",
    "cowboy", "cowgirl", "wrangler", "apiarist", "orchardist",
    "landscaper", "arborist", "forester", "lumberjack",
    "sawyer", "miller", "prospector", "assayer", "smelter",
    "pipefitter", "ironworker", "steelworker", "tinsmith",
    "coppersmith", "gemcutter", "lapidary", "clockmaker",
    "gunsmith", "bladesmith", "armorer", "swordsmith",
    "manicurist", "esthetician", "masseur", "masseuse",
    "apothecary", "druggist", "projectionist", "stagehand",
    "stuntwoman", "puppeteer", "ventriloquist", "hypnotist",
    "fortuneteller", "psychic", "clairvoyant", "ballerina",
    "aerialist", "librettist", "lyricist", "vocalist",
    "soloist", "chorister", "typographer", "biographer"];
  it("every new head x separator redacts victim + surname", () => {
    for (const h of heads) {
      for (const t of [`${h}: victim smith`, `${h} victim smith`,
        `${h} - victim smith`, `${h} | victim smith`,
        `${h}：victim smith`, `${h}2: victim smith`,
        `${h}: (victim smith)`, `[${h}] victim smith`,
        `${h}¤victim smith`, `${h}: victim¤smith`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim")
          && !/(^|\s)smith(\s|$)/.test(out), `${t} -> ${out}`);
      }
    }
  });
  it("legit anchor desk/mechanic shop/etc preserved", () => {
    for (const t of ["anchor desk today", "anchor desk",
      "mechanic shop today", "mechanic shop",
      "welder shop today", "baker shop today",
      "butcher shop today", "sailor ship today",
      "soldier unit today", "choreographer dance today",
      "theologian book today", "midwife service today",
      "cartographer map today", "electrician service today",
      "plumber service today", "grocer store today",
      "farmer market today", "juror duty today",
      "anchor desk tonight", "mechanic shop tonight"]) {
      assert.equal(strip(t), t, t);
    }
    for (const h of ["anchor", "mechanic", "midwife",
      "choreographer", "theologian"]) {
      const out = strip(`${h}: victim smith`);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${h} -> ${out}`);
    }
  });
});

describe("channel saloon/clubhouse stems, legit bare, timeline", () => {
  const stems = ["saloon", "clubhouse", "treehouse",
    "boathouse", "lighthouse", "warehouse", "penthouse",
    "townhouse", "playhouse", "greenhouse", "bathhouse",
    "roadhouse", "bakehouse", "brewhouse", "smokehouse",
    "storehouse", "courthouse", "firehouse", "schoolhouse",
    "doghouse", "henhouse", "icehouse", "outhouse",
    "safehouse", "guesthouse", "farmhouse", "workhouse",
    "chophouse", "alehouse", "coffeehouse", "teahouse",
    "steakhouse", "operahouse", "nightclub", "bookclub",
    "fanclub", "supperclub", "stripclub", "beachclub",
    "golfclub", "tennisclub", "yachtclub", "jazzclub",
    "comedyclub", "sportsbar", "winebar", "divebar",
    "cocktailbar", "tapasbar", "sushibar", "oysterbar",
    "rawbar", "juicebar", "snackbar", "saladbar", "rooftop",
    "terrace", "patio", "courtyard", "playground",
    "campground", "campsite", "cabin", "cottage", "villa",
    "mansion", "castle", "palace", "fortress", "tower",
    "windmill", "sawmill", "factory", "workshop", "cinema",
    "casino", "dojo", "rink", "stadium", "ballpark",
    "racetrack", "speedway", "airport", "hangar", "depot",
    "terminal", "marina", "harbor", "beach", "island",
    "lagoon", "waterfall", "canyon", "valley", "meadow",
    "prairie", "forest", "jungle", "desert", "oasis",
    "glacier", "volcano", "mountain", "cliff", "cave",
    "cavern", "grotto", "quarry", "bunker", "shelter",
    "hideout", "lookout", "watchtower", "checkpoint",
    "outpost", "garrison", "barracks", "headquarters",
    "precinct", "hospital", "clinic", "hospice", "nursery",
    "kindergarten", "school", "academy", "seminary",
    "monastery", "convent", "abbey", "cathedral", "chapel",
    "church", "mosque", "synagogue", "temple", "shrine",
    "parish", "inn", "lodge", "hostel", "hotel", "motel",
    "resort", "spa", "gym", "poolhall", "dancehall",
    "musichall", "bowlingalley"];
  const comp = "smith-" + "jones-".repeat(30) + "brown";
  const bad = [
    ...stems.flatMap((s) => [s + "123", s + "-123", s + "-victim",
      s + "¤123", s + "§123", s + "-iv", s + "iv"]),
    "saloon-chat-" + comp, "clubhouse-team-" + comp,
    "saloon-" + comp, "clubhouse-" + comp,
  ];
  const legit = [...stems, "saloon-aa", "clubhouse-aa",
    "saloon-chat", "clubhouse-team", "treehouse-chat"];
  it("strip = redact exactly, field redacted, legit preserved", () => {
    for (const c of legit) {
      assert.equal(redactChannelName(c), c, c);
      assert.equal(strip(c), c, c);
      assert.equal(strip(c + " today"), c + " today", c);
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
    assert.equal(strip("saloon-victim today"), "saloon-victim today");
    assert.equal(strip("clubhouse-victim today"),
      "clubhouse-victim today");
  });
  it("timeline oracle uniform for saloon/clubhouse + legit", async () => {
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

describe("separators ¤§¶†‡• etc strip+prose govern", () => {
  const seps = ["¤", "§", "¶", "†", "‡", "•", "·", "‣", "⁃",
    "©", "®", "™", "°", "′", "‵", "※", "⁂", "⁅", "⁆", "⁇",
    "⁈", "⁉", "⁊", "⁋", "⁌", "⁍", "⁎", "⁏", "⁐", "⁑", "⁒",
    "⁓", "⁔", "⁕", "⁖", "⁗", "⁘", "⁙", "⁚", "⁛", "⁜", "⁝",
    "⁞", "¦", "«", "»", "¬", "±", "×", "÷", "‖", "․", "‥",
    "…", "‰", "‱", "″", "‴", "‶", "‷", "‸", "‹", "›", "‼",
    "‽", "‾", "‿", "⁀", "⁁", "⁄"];
  it("separator shapes redact whole, legit compounds survive", () => {
    for (const sep of seps) {
      for (const t of [`victim${sep}smith`, `user${sep}123`,
        `general${sep}123`, `general${sep}victim`,
        `owner: victim${sep}smith`, `owner${sep}victim smith`,
        `choreographer${sep}victim smith`,
        `join general${sep}123 today`,
        `mod-123${sep}smith`, `saloon${sep}123`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim") && !out.includes("smith")
          && !out.includes("123"), `${t} -> ${out}`);
      }
      assert.equal(strip(`general${sep}aa`), `general${sep}aa`);
      assert.equal(strip(`general${sep}chat`), `general${sep}chat`);
    }
  });
  it("prose marker separators govern, essay discussed visible", () => {
    const cases = [];
    const visible = new Set();
    seps.forEach((sep, i) => {
      for (const [m, bad, leg] of MARKERS) {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${sep}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${sep}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
        cases.push([`${m}|${i}|bbad`,
          prose(`zephyr\n${m}\n\n${sep}${bad}`)]);
        cases.push([`${m}|${i}|bleg`,
          prose(`zephyr\n${m}\n\n${sep}${leg}`)]);
        visible.add(`${m}|${i}|bleg`);
      }
    });
    cases.push(["essay-sep",
      prose("zephyr essay visibility¤private discussed")]);
    visible.add("essay-sep");
    expectVisible(cases, visible, 80);
  });
});

describe("invisibles 034F/061C/180E/FEFF/FFF0/1BCA/1D165 etc", () => {
  const invs = ["\u034f", "\u061c", "\u180e", "\ufeff",
    "\ufff0", "\ufff8", "\ufff9", "\ufffa", "\ufffb",
    "\u{1bca0}", "\u{1bca1}", "\u{1bca2}", "\u{1bca3}",
    "\u{1d165}", "\u{1d166}", "\u{1d16d}", "\u{1d16e}",
    "\u{1d16f}", "\u{1d170}", "\u{1d171}", "\u{1d172}",
    "\u180b", "\u180c", "\u180d", "\u180f", "\u2065",
    "\u00ad", "\u115f", "\u1160", "\u17b4", "\u17b5",
    "\u2800", "\uffa0"];
  it("invisibles split names/channels whole", () => {
    for (const inv of invs) {
      for (const t of [`owner: victim${inv}smith`,
        `owner: victim ${inv}smith`, `owner: victim${inv} smith`,
        `owner:${inv}victim smith`, `own${inv}er: victim smith`,
        `owner: vic${inv}tim smith`, `@victim${inv}smith`,
        `by victim${inv}smith`, `chat:victim${inv}smith`,
        `victim${inv}smith`, `general${inv}123`,
        `user${inv}123`, `midwife: victim${inv}smith`,
        `saloon${inv}123`]) {
        const out = strip(t);
        for (const frag of ["victim", "smith", "tim", "123"]) {
          assert.ok(!out.includes(frag),
            `${JSON.stringify(t)} -> ${JSON.stringify(out)} leaks ${frag}`);
        }
      }
      assert.equal(strip(`general${inv}`), `general${inv}`);
    }
  });
  it("prose marker invisibles govern, essay discussed visible", () => {
    const cases = [];
    const visible = new Set();
    invs.forEach((inv, i) => {
      for (const [m, bad, leg] of MARKERS) {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${inv}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${inv}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
        cases.push([`${m}|${i}|bbad`,
          prose(`zephyr\n${m}\n\n${inv}${bad}`)]);
        cases.push([`${m}|${i}|bleg`,
          prose(`zephyr\n${m}\n\n${inv}${leg}`)]);
        visible.add(`${m}|${i}|bleg`);
        const split = m.slice(0, 3) + inv + m.slice(3);
        cases.push([`${m}|${i}|sbad`, prose(`zephyr\n${split}: ${bad}`)]);
        cases.push([`${m}|${i}|sleg`, prose(`zephyr\n${split}: ${leg}`)]);
        visible.add(`${m}|${i}|sleg`);
      }
    });
    cases.push(["essay-inv",
      prose("zephyr essay visibility\ufeffprivate discussed")]);
    visible.add("essay-inv");
    expectVisible(cases, visible, 80);
  });
});

describe("subkeys alpha3/bakersdozen/gross/pair/trio/etc parity", () => {
  const keys = ["abc", "xyz", "aaa", "qaz", "def", "uvw",
    "bakersdozen", "gross", "pair", "trio", "duo", "quartet",
    "quintet", "sextet", "septet", "octet", "nonet", "dectet",
    "couple", "brace", "singleton", "doubleoh", "doublezero",
    "tripleoh", "zeroth", "firstly", "secondly", "thirdly",
    "fourthly", "fifthly", "sixthly", "seventhly", "eighthly",
    "ninthly", "tenthly", "once", "twice", "thrice", "single",
    "double", "triple", "quadruple", "quintuple", "sextuple",
    "septuple", "octuple", "aught", "googol", "myriad",
    "halfgross", "greatgross", "dozenandahalf", "oneandahalf",
    "twoandahalf", "threeandahalf", "ABC", "XYZ",
    "BakersDozen", "Gross", "Pair", "Trio", "DoubleOh",
    "Zeroth", "Firstly"];
  it("JSON every spelling, all homes, legit visible bad hidden", () => {
    const cases = [];
    const visible = new Set();
    for (const k of keys) {
      for (const [m, bad, leg] of MARKERS) {
        cases.push([`${m}|${k}|bad`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: bad })}`) }]);
        cases.push([`${m}|${k}|leg`,
          { data: NEUT(`"${m}":${JSON.stringify({ [k]: leg })}`) }]);
        visible.add(`${m}|${k}|leg`);
        cases.push([`${m}|${k}|bigbad`, {
          data: NEUT(`"${m}":${JSON.stringify({ [k]: bad })},"pad":"${pad(300000)}"`),
        }]);
        cases.push([`${m}|${k}|bigleg`, {
          data: NEUT(`"${m}":${JSON.stringify({ [k]: leg })},"pad":"${pad(300000)}"`),
        }]);
        visible.add(`${m}|${k}|bigleg`);
        cases.push([`${m}|${k}|metabad`, {
          data: `{"human":{"summary":"zephyr"}}`,
          metadata_json: JSON.stringify({ [m]: { [k]: bad } }),
        }]);
        cases.push([`${m}|${k}|metaleg`, {
          data: `{"human":{"summary":"zephyr"}}`,
          metadata_json: JSON.stringify({ [m]: { [k]: leg } }),
        }]);
        visible.add(`${m}|${k}|metaleg`);
      }
    }
    cases.push(["note-src", { data: NEUT(`"source":{"note":"user"}`) }]);
    cases.push(["note-vis-leg", { data: NEUT(`"visibility":{"note":"public"}`) }]);
    visible.add("note-vis-leg");
    expectVisible(cases, visible, 8);
  });
  it("prose parity every form, legit visible bad hidden", () => {
    const cases = [];
    const visible = new Set();
    const forms = (m, k, v) => [
      `${m}[${k}]=${v}`, `${m} ${k}=${v}`, `${m}(${k})=${v}`,
      `${m}{{${k}}}=${v}`, `a|${m}|${k}|${v}`,
      `a|${m}[${k}]|${v}`, `${m}:\n  ${k}: ${v}`,
      `${m}.${k}=${v}`, `${m}-${k}=${v}`, `${m}/${k}=${v}`,
      `${m}_${k}=${v}`, `${m} ${k} ${v}`, `${m}: ${k}=${v}`,
      `${m}: {${k}: ${v}}`, `a|${m}|${k}=${v}`,
      `${m}[+${k}]=${v}`, `${m} +${k}=${v}`,
    ];
    for (const k of ["abc", "xyz", "bakersdozen", "gross",
      "pair", "trio", "doubleoh", "zeroth", "firstly"]) {
      for (const [m, bad, leg] of MARKERS) {
        forms(m, k, bad).forEach((f, i) =>
          cases.push([`${m}|${k}|${i}|bad`, prose(`zephyr\n${f}`)]));
        forms(m, k, leg).forEach((f, i) => {
          cases.push([`${m}|${k}|${i}|leg`, prose(`zephyr\n${f}`)]);
          visible.add(`${m}|${k}|${i}|leg`);
        });
      }
    }
    expectVisible(cases, visible, 80);
  });
});

describe("blank arrows bracket/return chains", () => {
  it("mixed/blank-line bracket+return chains govern; essay visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\n[>", "\n\n]>", "\n\n(>", "\n\n)>",
      "\n\n{>", "\n\n}>", "\n\n<]>", "\n\n[⏎]>", "\n\n⏎[>",
      "\n\n[\n\n>", "\n\n⏎\n\n>", "\n\n>\n\n⏎", "\n\n↵>",
      "\n\n↵", "\n\n↩>", "\n\n↪>", "\n\n⤶>", "\n\n⤷>",
      "\n\n␍>", "\n\n␊>", "\n\n¶>", "\n\n[⏎", "\n\n(⏎",
      "\n\n{⏎", "\n\n⏎]", "\n\n⏎)", "\n\n⏎}", "\n\n[[>",
      "\n\n]]<", "\n\n((>", "\n\n))<", "\n\n{{>", "\n\n}}<",
      "\n\n[<", "\n\n]<", "\n\n(<", "\n\n)<", "\n\n{<",
      "\n\n}<", "\n\n⏎⏎[>", "\n\n[>⏎", "\u0085\u0085[>",
      "\n\n⌫>", "\n\n⮐>", "\n\n⏎<", "\n\n[⏎<", "\n\n>⏎",
      "\n\n<⏎", "\n\n[", "\n\n]", "\n\n(", "\n\n)", "\n\n{",
      "\n\n}", "\n\n[]>", "\n\n()>", "\n\n{}>", "\n\n[ ]>",
      "\n\n[\n]", "\n\n⏎[]", "\n\n[]⏎", "\n\n[⏎]",
      "\n\n(⏎)", "\n\n{⏎}", "\n\n⏎[⏎]", "\n\n[>]>",
      "\n\n>]>", "\n\n[>>", "\n\n>>]", "\n\n␍", "\n\n␊",
      "\n\n¶", "\n\n⌫", "\n\n↵[>", "\n\n[↵]>"];
    for (const [m, bad, leg] of MARKERS) {
      mids.forEach((mid, i) => {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${mid}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
      });
    }
    for (const [id, s] of [
      ["essay-bracket", "zephyr essay visibility\n\n[>private discussed"],
      ["essay-return", "zephyr essay visibility\n\n␍private discussed"],
      ["essay-bracket2", "zephyr essay visibility\n\n[]private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible, 80);
  });
});

describe("legit sha1/md5/fingerprint digests preserved", () => {
  const hex = (n) => "0123456789abcdef".repeat(Math.ceil(n / 16)).slice(0, n);
  it("digest forms preserved under digest keys", () => {
    const forms = [
      ["md5", hex(32)], ["md5", "md5:" + hex(32)],
      ["sha1", hex(40)], ["sha1", "sha1:" + hex(40)],
      ["sha224", hex(56)], ["sha256", hex(64)],
      ["sha384", hex(96)], ["sha512", hex(128)],
      ["sha512", "sha512:" + hex(128)],
      ["fingerprint", hex(32)], ["fingerprint", hex(40)],
      ["fingerprint", hex(64)], ["fingerprint", "sha256:" + hex(64)],
      ["fingerprint", "sha1:" + hex(40)],
      ["fingerprints", hex(64)],
      ["etag", hex(32)], ["etag", `"${hex(32)}"`],
      ["etag", `W/"${hex(32)}"`],
      ["commit", hex(40)], ["blob", hex(40)], ["tree", hex(40)],
    ];
    for (const k of ["v", "hash", "digest", "checksum",
      "sha256", "sha1", "md5", "fingerprint"]) {
      for (const val of [hex(32), hex(40), hex(64), hex(128),
        "md5:" + hex(32), "MD5:" + hex(32), "md5=" + hex(32),
        "sha1:" + hex(40), "SHA1:" + hex(40), "sha-1:" + hex(40),
        "sha1 " + hex(40), "sha256:" + hex(64),
        "sha512:" + hex(128), "sha-512:" + hex(128),
        "fingerprint:" + hex(64)]) {
        assert.deepEqual(stripIdentityFields({ [k]: val }),
          { [k]: val }, `${k} ${val.slice(0, 20)}`);
      }
      assert.deepEqual(
        stripIdentityFields({ outer: { [k]: "sha1:" + hex(40) } }),
        { outer: { [k]: "sha1:" + hex(40) } }, k);
      assert.equal(
        stripIdentityFields({ v: JSON.stringify({ [k]: "md5:" + hex(32) }) }).v,
        JSON.stringify({ [k]: "md5:" + hex(32) }), k);
      assert.deepEqual(
        stripIdentityFields({ [k]: ["md5:" + hex(32), "sha1:" + hex(40)] }),
        { [k]: ["md5:" + hex(32), "sha1:" + hex(40)] }, k);
    }
    for (const [k, val] of forms) {
      assert.deepEqual(stripIdentityFields({ [k]: val }),
        { [k]: val }, `${k} ${val.slice(0, 20)}`);
    }
    // Colon-byte fingerprint form.
    const bytes = Array.from({ length: 20 },
      (_, i) => (i * 7 % 256).toString(16).padStart(2, "0")).join(":");
    assert.deepEqual(stripIdentityFields({ fingerprint: bytes }),
      { fingerprint: bytes });
    // Tail / short / non-digest key still redacts; a
    // non-digest fingerprint value still strips whole.
    assert.ok(!strip("md5:" + hex(32) + " smith").includes("smith"));
    assert.ok(!strip("sha1:" + hex(40) + " smith").includes("smith"));
    assert.notEqual(stripIdentityFields({ hash: "md5:abc123" }).hash,
      "md5:abc123");
    assert.equal(stripIdentityFields({ owner: "md5:" + hex(32) }).owner,
      undefined);
    assert.equal(stripIdentityFields({ fingerprint: "victim" }).fingerprint,
      undefined);
  });
});
