// MCP re-audit 26 fix pins: surname heads beadle/
// choirmaster tranche + partial plural/possessive/hyphen/
// camel, legit compounds preserved; channel bar/bakery
// stems strip=redact timeline legit bare/-aa/-chat/today;
// separators dingbat/math/currency/geometric/control-
// picture/enclosed strip+prose govern legit aa/chat;
// invisibles controls/spaces/combining/enclosing/FFFC/
// U+13430; subkeys alpha4/Greek/Hebrew/metasyntactic/
// any-alpha structural parity (note governs); blank
// bracket technical/control/whitespace/separator/invisible
// mids; legit crc32/adler32/fnv/murmur/md5sha1/sha3/blake/
// ripemd/fingerprint/cid digests preserved.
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


describe("surname heads beadle/choirmaster tranche + partial", () => {
  const heads = [
    "beadle", "choirmaster", "choirmistress", "churchwarden", "sidesman", "sideswoman",
    "almoner", "apparitor", "summoner", "pardoner", "prior", "prioress",
    "canon", "prebendary", "archdeacon", "provost", "headmaster", "headmistress",
    "schoolmaster", "schoolmistress", "don", "bursar", "bandmaster", "bandleader",
    "concertmaster", "accompanist", "repetiteur", "impresario", "stagemanager", "scenographer",
    "dramaturg", "arranger", "orchestrator", "copyist", "engraver", "typesetter",
    "compositor", "pressman", "wainwright", "fuller", "currier", "harnessmaker",
    "whitesmith", "cutler", "pewterer", "brazier", "goldbeater", "patissier",
    "pastrycook", "souschef", "saucier", "maltster", "dairymaid", "cowman",
    "poulterer", "greengrocer", "fruiterer", "tobacconist", "newsagent", "stationer",
    "bookseller", "shipmaster", "boatswain", "bosun", "coxswain", "helmsman",
    "steersman", "lighthousekeeper", "lightkeeper", "harbourmaster", "harbormaster", "dockmaster",
    "wharfinger", "lighterman", "waterman", "sailmaker", "ropemaker", "caulker",
    "rigger", "justice", "townclerk", "parishclerk", "vestryman", "overseer",
    "exciseman", "customsofficer", "gauger", "tidewaiter", "coastguardsman", "lifeboatman",
    "fireman", "policeman", "policewoman", "patrolman", "watchman", "nightwatchman",
    "lamplighter", "dustman", "scavenger", "roadman", "lengthsman", "platelayer",
    "pointsman", "shunter", "stationmaster", "ticketcollector", "bookingclerk", "sicknurse",
    "healthvisitor", "bonesetter", "toothdrawer", "barbersurgeon", "leech", "housemaid",
    "parlourmaid", "chambermaid", "ladysmaid", "footman", "coachman", "stableman",
    "ostler", "hostler", "groundsman", "gamekeeper", "poacher", "woodman",
    "hedger", "ditcher", "thatcher", "slater", "tiler", "stonemason",
    "joiner", "cabinetmaker", "frenchpolisher", "gilder", "carver", "turner",
    "hoopmaker", "basketmaker", "brushmaker", "broommaker", "netmaker", "tentmaker",
    "glovemaker", "bootmaker", "clogger", "hatter", "clothier", "draper",
    "hosier", "glover", "furrier", "skinner", "fellmonger", "woolstapler",
    "clothmaker", "spinner", "warper", "sizer", "overlooker", "husbandman",
    "yeoman", "tenantfarmer", "landagent", "estateagent", "woodreeve", "hayward",
    "pinder", "poundkeeper", "molecatcher", "ratcatcher", "vermincatcher", "birdcatcher",
    "fowler", "falconer", "huntsman", "whipperin", "kennelman", "ploughman",
    "carter", "waggoner", "wagoner", "cattledealer", "horsedealer", "pigman",
    "shepherdess", "hind", "bothyman", "cattleman", "collier", "pitman",
    "hewer", "putter", "onsetter", "banksman", "engineman", "enginedriver",
    "stoker", "furnaceman", "puddler", "roller", "hammerman", "forgeman",
    "moulder", "coremaker", "fitter", "riveter", "plater", "striker",
    "datascientist", "webdeveloper", "productmanager", "projectmanager", "scrummaster", "uxdesigner",
    "graphicdesigner", "copywriter", "contentwriter", "technicalwriter", "grantwriter", "speechwriter",
    "ghostwriter", "showrunner", "podcaster", "youtuber", "tiktoker", "gamedeveloper",
    "leveldesigner", "sounddesigner", "motiondesigner", "storyboardartist", "conceptartist", "tattooartist",
    "makeupartist", "hairstylist", "nailtechnician", "yogainstructor", "pilatesinstructor", "lifecoach",
    "businesscoach", "realestateagent", "mortgagebroker", "insuranceagent", "travelagent", "weddingplanner",
    "eventplanner", "partyplanner", "interiordesigner", "landscapedesigner", "floraldesigner", "fashiondesigner",
    "fashionstylist", "personalshopper", "dogwalker", "dogsitter", "catsitter", "petsitter",
    "housesitter", "eldercaregiver", "homehealthaide", "phlebotomist", "radiographer", "sonographer",
    "airtrafficcontroller", "flightattendant", "rampagent", "baggagehandler", "ticketagent", "gateagent",
    "customsagent", "borderguard", "securityguard", "privateinvestigator", "bountyhunter", "processserver",
    "courtreporter", "signlanguageinterpreter", "proofreader", "copyeditor", "factchecker", "docent",
    "tourguide", "travelguide", "mountainguide", "skiinstructor", "divinginstructor", "surfinstructor",
    "drivinginstructor", "musicteacher", "danceteacher", "stepuncle", "stepaunt", "stepcousin",
    "godson", "goddaughter", "godchild", "fosterbrother", "fostersister", "adoptiveparent",
    "birthparent", "stepgrandfather", "stepgrandmother", "greatgrandfather", "greatgrandmother", "greatuncle",
    "greataunt", "secondcousin", "firstcousin", "motherinlaw", "fatherinlaw", "sisterinlaw",
    "brotherinlaw", "soninlaw", "daughterinlaw", "parentinlaw", "divorcee", "bachelor",
    "bachelorette", "spinster", "matron", "patriarch", "matriarch", "elder",
    "freshman", "sophomore", "undergraduate", "postgraduate", "alumnus", "alumna",
    "graduate", "schoolboy", "schoolgirl", "journeyman", "artisan", "craftsman",
    "craftswoman", "tradesman", "tradeswoman", "workman", "workwoman", "laborer",
    "labourer", "daylaborer", "migrantworker", "seasonalworker", "gigworker", "freelancer",
    "subcontractor", "mentee", "protege", "benefactor", "philanthropist", "lobbyist",
    "spokesperson", "ombudsman", "ombudswoman", "whistleblower", "informant", "eyewitness",
    "bystander", "passerby", "onlooker", "attendee", "contestant", "competitor",
    "rival", "challenger", "champion", "titleholder", "recordholder", "medalist",
    "olympian", "paralympian", "sprinter", "marathoner", "triathlete", "cyclist",
    "swimmer", "diver", "gymnast", "wrestler", "boxer", "judoka",
    "karateka", "fencer", "archer", "marksman", "sharpshooter", "goalkeeper",
    "goalie", "midfielder", "defender", "winger", "fullback", "halfback",
    "quarterback", "linebacker", "pitcher", "catcher", "shortstop", "outfielder",
    "infielder", "baseman", "batsman", "bowler", "wicketkeeper", "allrounder",
  ];
  it("every new head x separator redacts victim + surname", () => {
    for (const h of heads) {
      for (const t of [`${h}: victim smith`, `${h} victim smith`,
        `${h} - victim smith`, `${h} | victim smith`,
        `${h}：victim smith`, `${h}2: victim smith`,
        `${h}: (victim smith)`, `[${h}] victim smith`,
        `${h}✂victim smith`, `${h}: victim✂smith`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim")
          && !/(^|\s)smith(\s|$)/.test(out), `${t} -> ${out}`);
      }
    }
  });
  it("partial forms: plural/possessive/hyphen/camel heads whole", () => {
    for (const t of [
      "midwives victim smith", "midwives: victim smith",
      "wives victim smith", "men victim smith",
      "women victim smith", "children victim smith",
      "firemen victim smith", "policemen victim smith",
      "actresses victim smith", "waitresses victim smith",
      "princesses victim smith", "duchesses victim smith",
      "beadles victim smith", "choirmasters victim smith",
      "headmasters victim smith", "schoolmasters victim smith",
      "midwife's victim smith", "midwives' victim smith",
      "beadle's victim smith", "choirmaster's victim smith",
      "choir-master victim smith", "head-master victim smith",
      "school-master victim smith", "mid-wife victim smith",
      "mid_wife victim smith", "choir_master victim smith",
      "ChoirMaster victim smith", "choirMaster victim smith",
      "HeadMaster victim smith", "SchoolMaster victim smith",
      "band-leader victim smith", "station-master victim smith",
      "lighthouse-keeper victim smith",
      "mother-in-law victim smith", "father_in_law victim smith",
      "MotherInLaw victim smith",
    ]) {
      const out = strip(t);
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${t} -> ${out}`);
    }
  });
  it("legit compounds preserved", () => {
    for (const t of ["beadle office today", "beadle office",
      "choirmaster rehearsal today", "choirmaster choir today",
      "bandmaster concert today", "headmaster office today",
      "schoolmaster school today", "stationmaster office today",
      "lighthousekeeper cottage today", "gamekeeper cottage today",
      "groundsman shed today", "cowman barn today",
      "shepherdess flock today", "falconer falcon today",
      "greengrocer stall today", "newsagent shop today",
      "bookseller shop today", "patissier bakery today",
      "souschef kitchen today", "maltster brewery today",
      "shipmaster ship today", "boatswain deck today",
      "coxswain boat today", "helmsman wheel today",
      "choir-master rehearsal today", "head-master office today",
      "midwives service today", "beadles office today",
      "anchor desk today", "mechanic shop today"]) {
      assert.equal(strip(t), t, t);
    }
  });
});

describe("channel bar/bakery stems strip=redact timeline legit", () => {
  const stems = [
    "bar", "bakery", "restaurant", "coffeeshop", "bookshop", "bookstore",
    "giftshop", "toyshop", "petshop", "barbershop", "salon", "butchershop",
    "fishmarket", "farmersmarket", "fleamarket", "nightmarket", "foodcourt", "foodhall",
    "foodtruck", "brewery", "winery", "distillery", "vineyard", "orchard",
    "farm", "ranch", "barn", "stable", "preschool", "elementaryschool",
    "highschool", "middleschool", "medschool", "businessschool", "artschool", "musicschool",
    "danceschool", "drivingschool", "cookingschool", "languageschool", "summercamp", "daycamp",
    "bootcamp", "trainingcamp", "basecamp", "rvpark", "trailerpark", "apartment",
    "condominium", "duplex", "triplex", "loft", "dormitory", "dorm",
    "residencehall", "fraternity", "sorority", "chalet", "estate", "manor",
    "citadel", "stronghold", "shop", "store", "boutique", "outlet",
    "departmentstore", "conveniencestore", "grocerystore", "hardwarestore", "furniturestore", "clothingstore",
    "shoestore", "electronicsstore", "toystore", "musicstore", "sportsshop", "souvenirshop",
    "thriftshop", "pawnshop", "beautysalon", "nailsalon", "hairsalon", "tattooparlor",
    "massageparlor", "funeralhome", "mortuary", "crematorium", "cemetery", "graveyard",
    "mausoleum", "columbarium", "urgentcare", "emergencyroom", "dispensary", "laboratory",
    "observatory", "planetarium", "aquarium", "zoo", "botanicalgarden", "arboretum",
    "conservatory", "aviary", "butterflyhouse", "reptilehouse", "skatingrink", "icerink",
    "rollerrink", "skatepark", "bikepark", "dogpark", "waterpark", "themepark",
    "amusementpark", "carnival", "circus", "fair", "festival", "concert",
    "opera", "ballet", "countryclub", "healthclub", "fitnessclub", "brewpub",
    "gastropub", "beerhall", "beergarden", "winecellar", "tastingroom", "taproom",
    "cidery", "meadery", "patisserie", "boulangerie", "deli", "delicatessen",
    "souk", "medina", "piazza", "alcove", "hallway", "corridor",
    "stairwell", "elevator", "escalator", "office", "coworking", "branch",
    "refinery", "distributioncenter", "fulfillmentcenter", "datacenter", "serverroom", "controlroom",
    "boardroom", "meetingroom", "conferenceroom", "classroom", "lecturehall", "auditorium",
    "gymnasium", "cafeteria", "breakroom", "lockerroom", "restroom", "bathroom",
    "kitchen", "diningroom", "livingroom", "bedroom", "basement", "attic",
    "cellar", "pantry", "laundryroom", "mudroom", "sunroom", "playroom",
    "gameroom", "hometheater", "study", "firestation", "policestation", "postoffice",
    "cityhall", "townhall", "capitol", "embassy", "consulate", "heliport",
    "seaport", "ferryterminal", "busterminal", "trainstation", "subwaystation", "metrostation",
    "tramstop", "busstop", "parkinglot", "parkinggarage", "gasstation", "servicestation",
    "chargingstation", "reststop", "truckstop", "tollbooth", "bordercrossing", "customs",
    "immigration", "street", "avenue", "boulevard", "alley", "lane",
    "road", "highway", "bridge", "tunnel", "square",
  ];
  const comp = "smith-" + "jones-".repeat(30) + "brown";
  const bad = [
    ...stems.flatMap((s) => [s + "123", s + "-123", s + "-victim",
      s + "✂123", s + "$123", s + "-iv", s + "iv"]),
    "bar-chat-" + comp, "bakery-team-" + comp,
    "bar-" + comp, "bakery-" + comp,
  ];
  const legit = [...stems, "bar-aa", "bakery-aa",
    "bar-chat", "bakery-team", "restaurant-chat", "bar-team"];
  it("strip = redact exactly, field redacted, legit + today preserved", () => {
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
    assert.equal(strip("bar-victim today"), "bar-victim today");
    assert.equal(strip("bakery-victim today"), "bakery-victim today");
    assert.equal(strip("bar today"), "bar today");
    assert.equal(strip("bakery today"), "bakery today");
  });
  it("timeline oracle uniform for bar/bakery + legit", async () => {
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

describe("separators dingbat/math/currency/geometric/control/enclosed", () => {
  const seps = ["✂", "✁", "✃", "✄", "✆", "✇", "✈", "✉", "✊", "✋",
    "✌", "✍", "✎", "✏", "✐", "✑", "✒", "✓", "✔", "✕", "✖", "✗",
    "✘", "✙", "✚", "✛", "✜", "✝", "✞", "✟", "✠", "✡", "✢", "✣",
    "✤", "✥", "✦", "✧", "✨", "✩", "✪", "✫", "✬", "✭", "✮", "✯",
    "✰", "✱", "✲", "✳", "✴", "✵", "✶", "✷", "✸", "✹", "✺", "✻",
    "✼", "✽", "✾", "✿", "❀", "❁", "❂", "❃", "❄", "❅", "❆", "❇",
    "❈", "❉", "❊", "❋", "❍", "❏", "❐", "❑", "❒", "❖", "❘", "❙",
    "❚", "❛", "❜", "❝", "❞", "❡", "❢", "❣", "❤", "❥", "❦", "❧",
    "➔", "➘", "➙", "➚", "➛", "➜", "➝", "➞", "➟", "➠", "➡", "➢",
    "➣", "➤", "➥", "➦", "➧", "➨", "➩", "➪", "➫", "➬", "➭", "➮",
    "➯", "➱", "➲", "➳", "➴", "➵", "➶", "➷", "➸", "➹", "➺", "➻",
    "➼", "➽", "➾", "∀", "∁", "∂", "∃", "∄", "∅", "∆", "∇", "∈",
    "∉", "∊", "∋", "∌", "∍", "∎", "∏", "∐", "∑", "−", "∓", "∔",
    "∕", "∖", "∗", "∘", "∙", "√", "∛", "∜", "∝", "∞", "∟", "∠",
    "∡", "∢", "∣", "∤", "∥", "∦", "∧", "∨", "∩", "∪", "∫", "∬",
    "∭", "∮", "∯", "∰", "∱", "∲", "∳", "∴", "∵", "∶", "∷", "∸",
    "∹", "∺", "∻", "∼", "∽", "∾", "∿", "≀", "≁", "≂", "≃", "≄",
    "≅", "≆", "≇", "≈", "≉", "≊", "≋", "≌", "≍", "≎", "≏", "≐",
    "≑", "≒", "≓", "≔", "≕", "≖", "≗", "≘", "≙", "≚", "≛", "≜",
    "≝", "≞", "≟", "≠", "≡", "≢", "≣", "≤", "≥", "≦", "≧", "≨",
    "≩", "≪", "≫", "≬", "≭", "≮", "≯", "≰", "≱", "≲", "≳", "≴",
    "≵", "≶", "≷", "≸", "≹", "≺", "≻", "≼", "≽", "≾", "≿", "⊀",
    "⊁", "⊂", "⊃", "⊄", "⊅", "⊆", "⊇", "⊈", "⊉", "⊊", "⊋", "⊌",
    "⊍", "⊎", "⊏", "⊐", "⊑", "⊒", "⊓", "⊔", "⊕", "⊖", "⊗", "⊘",
    "⊙", "⊚", "⊛", "⊜", "⊝", "⊞", "⊟", "⊠", "⊡", "⊢", "⊣", "⊤",
    "⊥", "⊦", "⊧", "⊨", "⊩", "⊪", "⊫", "⊬", "⊭", "⊮", "⊯", "⊰",
    "⊱", "⊲", "⊳", "⊴", "⊵", "⊶", "⊷", "⊸", "⊹", "⊺", "⊻", "⊼",
    "⊽", "⊾", "⊿", "⋀", "⋁", "⋂", "⋃", "⋄", "⋅", "⋆", "⋇", "⋈",
    "⋉", "⋊", "⋋", "⋌", "⋍", "⋎", "⋏", "⋐", "⋑", "⋒", "⋓", "⋔",
    "⋕", "⋖", "⋗", "⋘", "⋙", "⋚", "⋛", "⋜", "⋝", "⋞", "⋟", "⋠",
    "⋡", "⋢", "⋣", "⋤", "⋥", "⋦", "⋧", "⋨", "⋩", "⋪", "⋫", "⋬",
    "⋭", "⋮", "⋯", "⋰", "⋱", "⋲", "⋳", "⋴", "⋵", "⋶", "⋷", "⋸",
    "⋹", "⋺", "⋻", "⋼", "⋽", "⋾", "⋿",
    "$", "¢", "£", "¤", "¥", "֏", "؋", "৳", "૱", "௹", "฿", "₠",
    "₡", "₢", "₣", "₤", "₥", "₦", "₧", "₨", "₩", "₪", "₫", "€",
    "₭", "₮", "₯", "₰", "₱", "₲", "₳", "₴", "₵", "₶", "₷", "₸",
    "₹", "₺", "₻", "₼", "₽", "₾", "₿", "﹩", "＄", "￠", "￡", "￥",
    "￦", "■", "□", "▢", "▣", "▤", "▥", "▦", "▧", "▨", "▩", "▪",
    "▫", "▬", "▭", "▮", "▯", "▰", "▱", "▲", "△", "▴", "▵", "▶",
    "▷", "▸", "▹", "►", "▻", "▼", "▽", "▾", "▿", "◀", "◁", "◂",
    "◃", "◄", "◅", "◆", "◇", "◈", "◉", "◊", "○", "◌", "◍", "◎",
    "●", "◐", "◑", "◒", "◓", "◔", "◕", "◖", "◗", "◘", "◙", "◚",
    "◛", "◜", "◝", "◞", "◟", "◠", "◡", "◢", "◣", "◤", "◥", "◦",
    "◧", "◨", "◩", "◪", "◫", "◬", "◭", "◮", "◯", "◰", "◱", "◲",
    "◳", "◴", "◵", "◶", "◷", "◸", "◹", "◺", "◻", "◼", "◽", "◾",
    "◿", "␀", "␁", "␂", "␃", "␄", "␅", "␆", "␇", "␈", "␉", "␊",
    "␋", "␌", "␍", "␎", "␏", "␐", "␑", "␒", "␓", "␔", "␕", "␖",
    "␗", "␘", "␙", "␚", "␛", "␜", "␝", "␞", "␟", "␠", "␡", "␢",
    "␣", "␤", "␥", "␦", "␧", "⑀", "⑁", "⑂", "⑃", "⑄", "⑅", "⑆",
    "⑇", "⑈", "⑉", "⑊", "⑋", "⑌", "⑍", "⑎", "⑏", "⑐", "⑑", "⑒",
    "⑓", "⑔", "⑕", "⑖", "⑗", "⑘", "⑙", "⑚", "⑛", "⑜", "⑝", "⑞",
    "⑟", "①", "②", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳",
    "⒈", "⒉", "⒊", "⒋", "⒌", "⒍", "⒎", "⒏", "⒐", "⒑", "⒒", "⒓",
    "⒔", "⒕", "⒖", "⒗", "⒘", "⒙", "⒚", "⒛", "⒜", "⒝", "⒞", "⒟",
    "⒠", "⒡", "⒢", "⒣", "⒤", "⒥", "⒦", "⒧", "⒨", "⒩", "⒪", "⒫",
    "⒬", "⒭", "⒮", "⒯", "⒰", "⒱", "⒲", "⒳", "⒴", "⒵", "Ⓐ", "Ⓑ",
    "Ⓒ", "Ⓓ", "Ⓔ", "Ⓕ", "Ⓖ", "Ⓗ", "Ⓘ", "Ⓙ", "Ⓚ", "Ⓛ", "Ⓜ", "Ⓝ",
    "Ⓞ", "Ⓟ", "Ⓠ", "Ⓡ", "Ⓢ", "Ⓣ", "Ⓤ", "Ⓥ", "Ⓦ", "Ⓧ", "Ⓨ", "Ⓩ",
    "ⓐ", "ⓑ", "ⓒ", "ⓓ", "ⓔ", "ⓕ", "ⓖ", "ⓗ", "ⓘ", "ⓙ", "ⓚ", "ⓛ",
    "ⓜ", "ⓝ", "ⓞ", "ⓟ", "ⓠ", "ⓡ", "ⓢ", "ⓣ", "ⓤ", "ⓥ", "ⓦ", "ⓧ",
    "ⓨ", "ⓩ", "⓪", "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨",
    "⑩", "⓫", "⓬", "⓭", "⓮", "⓯", "⓰", "⓱", "⓲", "⓳", "⓴", "⓵",
    "⓶", "⓷", "⓸", "⓹", "⓺", "⓻", "⓼", "⓽", "⓾", "⓿",
    "⌘", "⌥", "⌦", "⌫", "⌬", "⌭", "⌮", "⌯", "⌰", "⌱", "⌲", "⌳",
    "⌴", "⌵", "⌶", "⌷", "⌸", "⌹", "⌺", "⌻", "⌼", "⌽", "⌾", "⌿",
    "⍀", "⍁", "⍂", "⍃", "⍄", "⍅", "⍆", "⍇", "⍈", "⍉", "⍊", "⍋",
    "⍌", "⍍", "⍎", "⍏", "⍐", "⍑", "⍒", "⍓", "⍔", "⍕", "⍖", "⍗",
    "⍘", "⍙", "⍚", "⍛", "⍜", "⍝", "⍞", "⍟", "⍠", "⍡", "⍢", "⍣",
    "⍤", "⍥", "⍦", "⍧", "⍨", "⍩", "⍪", "⍫", "⍬", "⍭", "⍮", "⍯",
    "⍰", "⍱", "⍲", "⍳", "⍴", "⍵", "⍶", "⍷", "⍸", "⍹", "⍺", "⍻",
    "⍼", "⍽", "⍾", "⍿", "⎀", "⎁", "⎂", "⎃", "⎄", "⎅", "⎆", "⎇",
    "⎈", "⎉", "⎊", "⎋", "⎌", "⎍", "⎎", "⎏", "⎐", "⎑", "⎒", "⎓",
    "⎔", "⎕", "⎖", "⎗", "⎘", "⎙", "⎚", "⎛", "⎜", "⎝", "⎞", "⎟",
    "⎠", "⎡", "⎢", "⎣", "⎤", "⎥", "⎦", "⎧", "⎨", "⎩", "⎪", "⎫",
    "⎬", "⎭", "⎮", "⎯", "⎰", "⎱", "⎲", "⎳", "⎴", "⎵", "⎶", "⎷",
    "⎸", "⎹", "⎺", "⎻", "⎼", "⎽", "⎾", "⎿", "⏀", "⏁", "⏂", "⏃",
    "⏄", "⏅", "⏆", "⏇", "⏈", "⏉", "⏊", "⏋", "⏌", "⏍", "⏎", "⏏",
    "⏐", "⏑", "⏒", "⏓", "⏔", "⏕", "⏖", "⏗", "⏘", "⏙", "⏚", "⏛",
    "⏜", "⏝", "⏞", "⏟", "⏠", "⏡", "⏢", "⏣", "⏤", "⏥", "⏦", "⏧",
    "⏨", "⏩", "⏪", "⏫", "⏬", "⏭", "⏮", "⏯", "⏰", "⏱", "⏲", "⏳",
    "⏴", "⏵", "⏶", "⏷", "⏸", "⏹", "⏺", "⏻", "⏼", "⏽", "⏾", "⏿",
    "─", "━", "│", "┃", "┄", "┅", "┆", "┇", "┈", "┉", "┊", "┋",
    "┌", "┍", "┎", "┏", "┐", "┑", "┒", "┓", "└", "┕", "┖", "┗",
    "┘", "┙", "┚", "┛", "├", "┝", "┞", "┟", "┠", "┡", "┢", "┣",
    "┤", "┥", "┦", "┧", "┨", "┩", "┪", "┫", "┬", "┭", "┮", "┯",
    "┰", "┱", "┲", "┳", "┴", "┵", "┶", "┷", "┸", "┹", "┺", "┻",
    "┼", "┽", "┾", "┿", "╀", "╁", "╂", "╃", "╄", "╅", "╆", "╇",
    "╈", "╉", "╊", "╋", "╌", "╍", "╎", "╏", "═", "║", "╒", "╓",
    "╔", "╕", "╖", "╗", "╘", "╙", "╚", "╛", "╜", "╝", "╞", "╟",
    "╠", "╡", "╢", "╣", "╤", "╥", "╦", "╧", "╨", "╩", "╪", "╫",
    "╬", "╭", "╮", "╯", "╰", "╱", "╲", "╳", "╴", "╵", "╶", "╷",
    "╸", "╹", "╺", "╻", "╼", "╽", "╾", "╿", "▀", "▁", "▂", "▃",
    "▄", "▅", "▆", "▇", "█", "▉", "▊", "▋", "▌", "▍", "▎", "▏",
    "▐", "░", "▒", "▓", "▔", "▕", "▖", "▗", "▘", "▙", "▚", "▛",
    "▜", "▝", "▞", "▟", "☀", "☁", "☂", "☃", "☄", "★", "☆", "☇",
    "☈", "☉", "☊", "☋", "☌", "☍", "☎", "☏", "☐", "☑", "☒", "☓",
    "☔", "☕", "☖", "☗", "☘", "☙", "☚", "☛", "☜", "☝", "☞", "☟",
    "☠", "☡", "☢", "☣", "☤", "☥", "☦", "☧", "☨", "☩", "☪", "☫",
    "☬", "☭", "☮", "☯", "☰", "☱", "☲", "☳", "☴", "☵", "☶", "☷",
    "☸", "☹", "☺", "☻", "☼", "☽", "☾", "☿", "♀", "♁", "♂", "♃",
    "♄", "♅", "♆", "♇", "♈", "♉", "♊", "♋", "♌", "♍", "♎", "♏",
    "♐", "♑", "♒", "♓", "♔", "♕", "♖", "♗", "♘", "♙", "♚", "♛",
    "♜", "♝", "♞", "♟", "♠", "♡", "♢", "♣", "♤", "♥", "♦", "♧",
    "♨", "♩", "♪", "♫", "♬", "♭", "♮", "♯", "♰", "♱", "♲", "♳",
    "♴", "♵", "♶", "♷", "♸", "♹", "♺", "♻", "♼", "♽", "♾", "♿",
    "⚀", "⚁", "⚂", "⚃", "⚄", "⚅", "⚆", "⚇", "⚈", "⚉", "⚊", "⚋",
    "⚌", "⚍", "⚎", "⚏", "⚐", "⚑", "⚒", "⚓", "⚔", "⚕", "⚖", "⚗",
    "⚘", "⚙", "⚚", "⚛", "⚜", "⚝", "⚞", "⚟", "⚠", "⚡", "⚢", "⚣",
    "⚤", "⚥", "⚦", "⚧", "⚨", "⚩", "⚪", "⚫", "⚬", "⚭", "⚮", "⚯",
    "⚰", "⚱", "⚲", "⚳", "⚴", "⚵", "⚶", "⚷", "⚸", "⚹", "⚺", "⚻",
    "⚼", "⚽", "⚾", "⚿", "⛀", "⛁", "⛂", "⛃", "⛄", "⛅", "⛆", "⛇",
    "⛈", "⛉", "⛊", "⛋", "⛌", "⛍", "⛎", "⛏", "⛐", "⛑", "⛒", "⛓",
    "⛔", "⛕", "⛖", "⛗", "⛘", "⛙", "⛚", "⛛", "⛜", "⛝", "⛞", "⛟",
    "⛠", "⛡", "⛢", "⛣", "⛤", "⛥", "⛦", "⛧", "⛨", "⛩", "⛪", "⛫",
    "⛬", "⛭", "⛮", "⛯", "⛰", "⛱", "⛲", "⛳", "⛴", "⛵", "⛶", "⛷",
    "⛸", "⛹", "⛺", "⛻", "⛼", "⛽", "⛾", "⛿",
    "🄰", "🄱", "🅰", "🅱", "🅲", "🅳", "🅴", "🅵", "🅶", "🅷", "🅸", "🅹",
    "🅺", "🅻", "🅼", "🅽", "🅾", "🅿", "🆀", "🆁", "🆂", "🆃", "🆄", "🆅",
    "🆆", "🆇", "🆈", "🆉", "🆊", "🆋", "🆌", "🆍", "🆎", "🆏", "🆐", "🆑",
    "🆒", "🆓", "🆔", "🆕", "🆖", "🆗", "🆘", "🆙", "🆚", "🆛", "🆜", "🆝",
    "🆞", "🆟", "🆠", "🆡", "🆢", "🆣", "🆤", "🆥", "🆦", "🆧", "🆨", "🆩",
    "🆪", "🆫", "🆬", "🆭", "🆮", "🆯", "🆰", "🆱", "🆲", "🆳", "🆴", "🆵",
    "🆶", "🆷", "🆸", "🆹", "🆺", "🆻", "🆼", "🆽", "🆾", "🆿", "🇀", "🇁",
    "🇂", "🇃", "🇄", "🇅", "🇆", "🇇", "🇈", "🇉", "🇊", "🇋", "🇌", "🇍",
    "🇎", "🇏", "🇐", "🇑", "🇒", "🇓", "🇔", "🇕", "🇖", "🇗", "🇘", "🇙",
    "🇚", "🇛", "🇜", "🇝", "🇞", "🇟", "🇠", "🇡", "🇢", "🇣", "🇤", "🇥",
    "🇦", "🇧", "🇨", "🇩", "🇪", "🇫", "🇬", "🇭", "🇮", "🇯", "🇰", "🇱",
    "🇲", "🇳", "🇴", "🇵", "🇶", "🇷", "🇸", "🇹", "🇺", "🇻", "🇼", "🇽",
    "🇾", "🇿", "🈀", "🈁", "🈂", "🈃", "🈄", "🈅", "🈆", "🈇", "🈈", "🈉",
    "🈊", "🈋", "🈌", "🈍", "🈎", "🈏", "🈐", "🈑", "🈒", "🈓", "🈔", "🈕",
    "🈖", "🈗", "🈘", "🈙", "🈚", "🈛", "🈜", "🈝", "🈞", "🈟", "🈠", "🈡",
    "🈢", "🈣", "🈤", "🈥", "🈦", "🈧", "🈨", "🈩", "🈪", "🈫", "🈬", "🈭",
    "🈮", "🈯", "🈰", "🈱", "🈲", "🈳", "🈴", "🈵", "🈶", "🈷", "🈸", "🈹",
    "🈺", "🈻", "🈼", "🈽", "🈾", "🈿", "🉀", "🉁", "🉂", "🉃", "🉄", "🉅",
    "🉆", "🉇", "🉈", "🉉", "🉊", "🉋", "🉌", "🉍", "🉎", "🉏", "🉐", "🉑",
    "🉒", "🉓", "🉔", "🉕", "🉖", "🉗", "🉘", "🉙", "🉚", "🉛", "🉜", "🉝",
    "🉞", "🉟", "🉠", "🉡", "🉢", "🉣", "🉤", "🉥", "🉦", "🉧", "🉨", "🉩",
    "🉪", "🉫", "🉬", "🉭", "🉮", "🉯", "🉰", "🉱", "🉲", "🉳", "🉴", "🉵",
    "🉶", "🉷", "🉸", "🉹", "🉺", "🉻", "🉼", "🉽", "🉾", "🉿",
    "🌀", "🌁", "🌂", "🌃", "🌄", "🌅", "🌆", "🌇", "🌈", "🌉", "🌊", "🌋",
    "🌌", "🌍", "🌎", "🌏", "🌐", "🌑", "🌒", "🌓", "🌔", "🌕", "🌖", "🌗",
    "🌘", "🌙", "🌚", "🌛", "🌜", "🌝", "🌞", "🌟", "🌠", "🌡", "🌢", "🌣",
    "🌤", "🌥", "🌦", "🌧", "🌨", "🌩", "🌪", "🌫", "🌬", "🌭", "🌮", "🌯",
    "🌰", "🌱", "🌲", "🌳", "🌴", "🌵", "🌶", "🌷", "🌸", "🌹", "🌺", "🌻",
    "🌼", "🌽", "🌾", "🌿", "🍀", "🍁", "🍂", "🍃", "🍄", "🍅", "🍆", "🍇",
    "🍈", "🍉", "🍊", "🍋", "🍌", "🍍", "🍎", "🍏", "🍐", "🍑", "🍒", "🍓",
    "🍔", "🍕", "🍖", "🍗", "🍘", "🍙", "🍚", "🍛", "🍜", "🍝", "🍞", "🍟",
    "🍠", "🍡", "🍢", "🍣", "🍤", "🍥", "🍦", "🍧", "🍨", "🍩", "🍪", "🍫",
    "🍬", "🍭", "🍮", "🍯", "🍰", "🍱", "🍲", "🍳", "🍴", "🍵", "🍶", "🍷",
    "🍸", "🍹", "🍺", "🍻", "🍼", "🍽", "🍾", "🍿", "🎀", "🎁", "🎂", "🎃",
    "🎄", "🎅", "🎆", "🎇", "🎈", "🎉", "🎊", "🎋", "🎌", "🎍", "🎎", "🎏",
    "🎐", "🎑", "🎒", "🎓", "🎔", "🎕", "🎖", "🎗", "🎘", "🎙", "🎚", "🎛",
    "🎜", "🎝", "🎞", "🎟", "🎠", "🎡", "🎢", "🎣", "🎤", "🎥", "🎦", "🎧",
    "🎨", "🎩", "🎪", "🎫", "🎬", "🎭", "🎮", "🎯", "🎰", "🎱", "🎲", "🎳",
    "🎴", "🎵", "🎶", "🎷", "🎸", "🎹", "🎺", "🎻", "🎼", "🎽", "🎾", "🎿",
    "🏀", "🏁", "🏂", "🏃", "🏄", "🏅", "🏆", "🏇", "🏈", "🏉", "🏊", "🏋",
    "🏌", "🏍", "🏎", "🏏", "🏐", "🏑", "🏒", "🏓", "🏔", "🏕", "🏖", "🏗",
    "🏘", "🏙", "🏚", "🏛", "🏜", "🏝", "🏞", "🏟", "🏠", "🏡", "🏢", "🏣",
    "🏤", "🏥", "🏦", "🏧", "🏨", "🏩", "🏪", "🏫", "🏬", "🏭", "🏮", "🏯",
    "🏰", "🏱", "🏲", "🏳", "🏴", "🏵", "🏶", "🏷", "🏸", "🏹", "🏺", "🏻",
    "🏼", "🏽", "🏾", "🏿", "🐀", "🐁", "🐂", "🐃", "🐄", "🐅", "🐆", "🐇",
    "🐈", "🐉", "🐊", "🐋", "🐌", "🐍", "🐎", "🐏", "🐐", "🐑", "🐒", "🐓",
    "🐔", "🐕", "🐖", "🐗", "🐘", "🐙", "🐚", "🐛", "🐜", "🐝", "🐞", "🐟",
    "🐠", "🐡", "🐢", "🐣", "🐤", "🐥", "🐦", "🐧", "🐨", "🐩", "🐪", "🐫",
    "🐬", "🐭", "🐮", "🐯", "🐰", "🐱", "🐲", "🐳", "🐴", "🐵", "🐶", "🐷",
    "🐸", "🐹", "🐺", "🐻", "🐼", "🐽", "🐾", "🐿", "👀", "👁", "👂", "👃",
    "👄", "👅", "👆", "👇", "👈", "👉", "👊", "👋", "👌", "👍", "👎", "👏",
    "👐", "👑", "👒", "👓", "👔", "👕", "👖", "👗", "👘", "👙", "👚", "👛",
    "👜", "👝", "👞", "👟", "👠", "👡", "👢", "👣", "👤", "👥", "👦", "👧",
    "👨", "👩", "👪", "👫", "👬", "👭", "👮", "👯", "👰", "👱", "👲", "👳",
    "👴", "👵", "👶", "👷", "👸", "👹", "👺", "👻", "👼", "👽", "👾", "👿",
    "💀", "💁", "💂", "💃", "💄", "💅", "💆", "💇", "💈", "💉", "💊", "💋",
    "💌", "💍", "💎", "💏", "💐", "💑", "💒", "💓", "💔", "💕", "💖", "💗",
    "💘", "💙", "💚", "💛", "💜", "💝", "💞", "💟", "💠", "💡", "💢", "💣",
    "💤", "💥", "💦", "💧", "💨", "💩", "💪", "💫", "💬", "💭", "💮", "💯",
    "💰", "💱", "💲", "💳", "💴", "💵", "💶", "💷", "💸", "💹", "💺", "💻",
    "💼", "💽", "💾", "💿", "📀", "📁", "📂", "📃", "📄", "📅", "📆", "📇",
    "📈", "📉", "📊", "📋", "📌", "📍", "📎", "📏", "📐", "📑", "📒", "📓",
    "📔", "📕", "📖", "📗", "📘", "📙", "📚", "📛", "📜", "📝", "📞", "📟",
    "📠", "📡", "📢", "📣", "📤", "📥", "📦", "📧", "📨", "📩", "📪", "📫",
    "📬", "📭", "📮", "📯", "📰", "📱", "📲", "📳", "📴", "📵", "📶", "📷",
    "📸", "📹", "📺", "📻", "📼", "📽", "📾", "📿", "🔀", "🔁", "🔂", "🔃",
    "🔄", "🔅", "🔆", "🔇", "🔈", "🔉", "🔊", "🔋", "🔌", "🔍", "🔎", "🔏",
    "🔐", "🔑", "🔒", "🔓", "🔔", "🔕", "🔖", "🔗", "🔘", "🔙", "🔚", "🔛",
    "🔜", "🔝", "🔞", "🔟", "🔠", "🔡", "🔢", "🔣", "🔤", "🔥", "🔦", "🔧",
    "🔨", "🔩", "🔪", "🔫", "🔬", "🔭", "🔮", "🔯", "🔰", "🔱", "🔲", "🔳",
    "🔴", "🔵", "🔶", "🔷", "🔸", "🔹", "🔺", "🔻", "🔼", "🔽", "🕀", "🕁",
    "🕂", "🕃", "🕄", "🕅", "🕆", "🕇", "🕈", "🕉", "🕊", "🕋", "🕌", "🕍",
    "🕎", "🕏", "🕐", "🕑", "🕒", "🕓", "🕔", "🕕", "🕖", "🕗", "🕘", "🕙",
    "🕚", "🕛", "🕜", "🕝", "🕞", "🕟", "🕠", "🕡", "🕢", "🕣", "🕤", "🕥",
    "🕦", "🕧", "🕨", "🕩", "🕪", "🕫", "🕬", "🕭", "🕮", "🕯", "🕰", "🕱",
    "🕲", "🕳", "🕴", "🕵", "🕶", "🕷", "🕸", "🕹", "🕺", "🕻", "🕼", "🕽",
    "🕾", "🕿", "🖀", "🖁", "🖂", "🖃", "🖄", "🖅", "🖆", "🖇", "🖈", "🖉",
    "🖊", "🖋", "🖌", "🖍", "🖎", "🖏", "🖐", "🖑", "🖒", "🖓", "🖔", "🖕",
    "🖖", "🖗", "🖘", "🖙", "🖚", "🖛", "🖜", "🖝", "🖞", "🖟", "🖠", "🖡",
    "🖢", "🖣", "🖤", "🖥", "🖦", "🖧", "🖨", "🖩", "🖪", "🖫", "🖬", "🖭",
    "🖮", "🖯", "🖰", "🖱", "🖲", "🖳", "🖴", "🖵", "🖶", "🖷", "🖸", "🖹",
    "🖺", "🖻", "🖼", "🖽", "🖾", "🖿", "🗀", "🗁", "🗂", "🗃", "🗄", "🗅",
    "🗆", "🗇", "🗈", "🗉", "🗊", "🗋", "🗌", "🗍", "🗎", "🗏", "🗐", "🗑",
    "🗒", "🗓", "🗔", "🗕", "🗖", "🗗", "🗘", "🗙", "🗚", "🗛", "🗜", "🗝",
    "🗞", "🗟", "🗠", "🗡", "🗢", "🗣", "🗤", "🗥", "🗦", "🗧", "🗨", "🗩",
    "🗪", "🗫", "🗬", "🗭", "🗮", "🗯", "🗰", "🗱", "🗲", "🗳", "🗴", "🗵",
    "🗶", "🗷", "🗸", "🗹", "🗺", "🗻", "🗼", "🗽", "🗾", "🗿", "🙀", "🙁",
    "🙂", "🙃", "🙄", "🙅", "🙆", "🙇", "🙈", "🙉", "🙊", "🙋", "🙌", "🙍",
    "🙎", "🙏", "🙐", "🙑", "🙒", "🙓", "🙔", "🙕", "🙖", "🙗", "🙘", "🙙",
    "🙚", "🙛", "🙜", "🙝", "🙞", "🙟", "🙠", "🙡", "🙢", "🙣", "🙤", "🙥",
    "🙦", "🙧", "🙨", "🙩", "🙪", "🙫", "🙬", "🙭", "🙮", "🙯", "🙰", "🙱",
    "🙲", "🙳", "🙴", "🙵", "🙶", "🙷", "🙸", "🙹", "🙺", "🙻", "🙼", "🙽",
    "🙾", "🙿", "🚀", "🚁", "🚂", "🚃", "🚄", "🚅", "🚆", "🚇", "🚈", "🚉",
    "🚊", "🚋", "🚌", "🚍", "🚎", "🚏", "🚐", "🚑", "🚒", "🚓", "🚔", "🚕",
    "🚖", "🚗", "🚘", "🚙", "🚚", "🚛", "🚜", "🚝", "🚞", "🚟", "🚠", "🚡",
    "🚢", "🚣", "🚤", "🚥", "🚦", "🚧", "🚨", "🚩", "🚪", "🚫", "🚬", "🚭",
    "🚮", "🚯", "🚰", "🚱", "🚲", "🚳", "🚴", "🚵", "🚶", "🚷", "🚸", "🚹",
    "🚺", "🚻", "🚼", "🚽", "🚾", "🚿", "🛀", "🛁", "🛂", "🛃", "🛄", "🛅",
    "🛆", "🛇", "🛈", "🛉", "🛊", "🛋", "🛌", "🛍", "🛎", "🛏", "🛐", "🛑",
    "🛒", "🛓", "🛔", "🛕", "🛖", "🛗", "🛘", "🛙", "🛚", "🛛", "🛜", "🛝",
    "🛞", "🛟", "🛠", "🛡", "🛢", "🛣", "🛤", "🛥", "🛦", "🛧", "🛨", "🛩",
    "🛪", "🛫", "🛬", "🛭", "🛮", "🛯", "🛰", "🛱", "🛲", "🛳", "🛴", "🛵",
    "🛶", "🛷", "🛸", "🛹", "🛺", "🛻", "🛼", "🛽", "🛾", "🛿",
    "⟀", "⟁", "⟂", "⟃", "⟄", "⟅", "⟆", "⟇", "⟈", "⟉", "⟊", "⟋",
    "⟌", "⟍", "⟎", "⟏", "⟐", "⟑", "⟒", "⟓", "⟔", "⟕", "⟖", "⟗",
    "⟘", "⟙", "⟚", "⟛", "⟜", "⟝", "⟞", "⟟", "⟠", "⟡", "⟢", "⟣",
    "⟤", "⟥", "⟦", "⟧", "⟨", "⟩", "⟪", "⟫", "⟬", "⟭", "⟮", "⟯",
    "⟰", "⟱", "⟲", "⟳", "⟴", "⟵", "⟶", "⟷", "⟸", "⟹", "⟺", "⟻",
    "⟼", "⟽", "⟾", "⟿", "⤀", "⤁", "⤂", "⤃", "⤄", "⤅", "⤆", "⤇",
    "⤈", "⤉", "⤊", "⤋", "⤌", "⤍", "⤎", "⤏", "⤐", "⤑", "⤒", "⤓",
    "⤔", "⤕", "⤖", "⤗", "⤘", "⤙", "⤚", "⤛", "⤜", "⤝", "⤞", "⤟",
    "⤠", "⤡", "⤢", "⤣", "⤤", "⤥", "⤦", "⤧", "⤨", "⤩", "⤪", "⤫",
    "⤬", "⤭", "⤮", "⤯", "⤰", "⤱", "⤲", "⤳", "⤴", "⤵", "⤶", "⤷",
    "⤸", "⤹", "⤺", "⤻", "⤼", "⤽", "⤾", "⤿", "⥀", "⥁", "⥂", "⥃",
    "⥄", "⥅", "⥆", "⥇", "⥈", "⥉", "⥊", "⥋", "⥌", "⥍", "⥎", "⥏",
    "⥐", "⥑", "⥒", "⥓", "⥔", "⥕", "⥖", "⥗", "⥘", "⥙", "⥚", "⥛",
    "⥜", "⥝", "⥞", "⥟", "⥠", "⥡", "⥢", "⥣", "⥤", "⥥", "⥦", "⥧",
    "⥨", "⥩", "⥪", "⥫", "⥬", "⥭", "⥮", "⥯", "⥰", "⥱", "⥲", "⥳",
    "⥴", "⥵", "⥶", "⥷", "⥸", "⥹", "⥺", "⥻", "⥼", "⥽", "⥾", "⥿",
    "⦀", "⦁", "⦂", "⦃", "⦄", "⦅", "⦆", "⦇", "⦈", "⦉", "⦊", "⦋",
    "⦌", "⦍", "⦎", "⦏", "⦐", "⦑", "⦒", "⦓", "⦔", "⦕", "⦖", "⦗",
    "⦘", "⦙", "⦚", "⦛", "⦜", "⦝", "⦞", "⦟", "⦠", "⦡", "⦢", "⦣",
    "⦤", "⦥", "⦦", "⦧", "⦨", "⦩", "⦪", "⦫", "⦬", "⦭", "⦮", "⦯",
    "⦰", "⦱", "⦲", "⦳", "⦴", "⦵", "⦶", "⦷", "⦸", "⦹", "⦺", "⦻",
    "⦼", "⦽", "⦾", "⦿", "⧀", "⧁", "⧂", "⧃", "⧄", "⧅", "⧆", "⧇",
    "⧈", "⧉", "⧊", "⧋", "⧌", "⧍", "⧎", "⧏", "⧐", "⧑", "⧒", "⧓",
    "⧔", "⧕", "⧖", "⧗", "⧘", "⧙", "⧚", "⧛", "⧜", "⧝", "⧞", "⧟",
    "⧠", "⧡", "⧢", "⧣", "⧤", "⧥", "⧦", "⧧", "⧨", "⧩", "⧪", "⧫",
    "⧬", "⧭", "⧮", "⧯", "⧰", "⧱", "⧲", "⧳", "⧴", "⧵", "⧶", "⧷",
    "⧸", "⧹", "⧺", "⧻", "⧼", "⧽", "⧾", "⧿", "⨀", "⨁", "⨂", "⨃",
    "⨄", "⨅", "⨆", "⨇", "⨈", "⨉", "⨊", "⨋", "⨌", "⨍", "⨎", "⨏",
    "⨐", "⨑", "⨒", "⨓", "⨔", "⨕", "⨖", "⨗", "⨘", "⨙", "⨚", "⨛",
    "⨜", "⨝", "⨞", "⨟", "⨠", "⨡", "⨢", "⨣", "⨤", "⨥", "⨦", "⨧",
    "⨨", "⨩", "⨪", "⨫", "⨬", "⨭", "⨮", "⨯", "⨰", "⨱", "⨲", "⨳",
    "⨴", "⨵", "⨶", "⨷", "⨸", "⨹", "⨺", "⨻", "⨼", "⨽", "⨾", "⨿",
    "⩀", "⩁", "⩂", "⩃", "⩄", "⩅", "⩆", "⩇", "⩈", "⩉", "⩊", "⩋",
    "⩌", "⩍", "⩎", "⩏", "⩐", "⩑", "⩒", "⩓", "⩔", "⩕", "⩖", "⩗",
    "⩘", "⩙", "⩚", "⩛", "⩜", "⩝", "⩞", "⩟", "⩠", "⩡", "⩢", "⩣",
    "⩤", "⩥", "⩦", "⩧", "⩨", "⩩", "⩪", "⩫", "⩬", "⩭", "⩮", "⩯",
    "⩰", "⩱", "⩲", "⩳", "⩴", "⩵", "⩶", "⩷", "⩸", "⩹", "⩺", "⩻",
    "⩼", "⩽", "⩾", "⩿", "⪀", "⪁", "⪂", "⪃", "⪄", "⪅", "⪆", "⪇",
    "⪈", "⪉", "⪊", "⪋", "⪌", "⪍", "⪎", "⪏", "⪐", "⪑", "⪒", "⪓",
    "⪔", "⪕", "⪖", "⪗", "⪘", "⪙", "⪚", "⪛", "⪜", "⪝", "⪞", "⪟",
    "⪠", "⪡", "⪢", "⪣", "⪤", "⪥", "⪦", "⪧", "⪨", "⪩", "⪪", "⪫",
    "⪬", "⪭", "⪮", "⪯", "⪰", "⪱", "⪲", "⪳", "⪴", "⪵", "⪶", "⪷",
    "⪸", "⪹", "⪺", "⪻", "⪼", "⪽", "⪾", "⪿", "⫀", "⫁", "⫂", "⫃",
    "⫄", "⫅", "⫆", "⫇", "⫈", "⫉", "⫊", "⫋", "⫌", "⫍", "⫎", "⫏",
    "⫐", "⫑", "⫒", "⫓", "⫔", "⫕", "⫖", "⫗", "⫘", "⫙", "⫚", "⫛",
    "⫝̸", "⫝", "⫞", "⫟", "⫠", "⫡", "⫢", "⫣", "⫤", "⫥", "⫦", "⫧",
    "⫨", "⫩", "⫪", "⫫", "⫬", "⫭", "⫮", "⫯", "⫰", "⫱", "⫲", "⫳",
    "⫴", "⫵", "⫶", "⫷", "⫸", "⫹", "⫺", "⫻", "⫼", "⫽", "⫾", "⫿",
    "⬀", "⬁", "⬂", "⬃", "⬄", "⬅", "⬆", "⬇", "⬈", "⬉", "⬊", "⬋",
    "⬌", "⬍", "⬎", "⬏", "⬐", "⬑", "⬒", "⬓", "⬔", "⬕", "⬖", "⬗",
    "⬘", "⬙", "⬚", "⬛", "⬜", "⬝", "⬞", "⬟", "⬠", "⬡", "⬢", "⬣",
    "⬤", "⬥", "⬦", "⬧", "⬨", "⬩", "⬪", "⬫", "⬬", "⬭", "⬮", "⬯",
    "⬰", "⬱", "⬲", "⬳", "⬴", "⬵", "⬶", "⬷", "⬸", "⬹", "⬺", "⬻",
    "⬼", "⬽", "⬾", "⬿", "⭀", "⭁", "⭂", "⭃", "⭄", "⭅", "⭆", "⭇",
    "⭈", "⭉", "⭊", "⭋", "⭌", "⭍", "⭎", "⭏", "⭐", "⭑", "⭒", "⭓",
    "⭔", "⭕", "⭖", "⭗", "⭘", "⭙", "⭚", "⭛", "⭜", "⭝", "⭞", "⭟",
    "⭠", "⭡", "⭢", "⭣", "⭤", "⭥", "⭦", "⭧", "⭨", "⭩", "⭪", "⭫",
    "⭬", "⭭", "⭮", "⭯", "⭰", "⭱", "⭲", "⭳", "⭴", "⭵", "⭶", "⭷",
    "⭸", "⭹", "⭺", "⭻", "⭼", "⭽", "⭾", "⭿"];
  it("separator shapes redact whole, legit aa/chat preserved", () => {
    for (const sep of seps) {
      for (const t of [`victim${sep}smith`, `user${sep}123`,
        `general${sep}123`, `general${sep}victim`,
        `owner: victim${sep}smith`, `owner${sep}victim smith`,
        `beadle${sep}victim smith`,
        `join general${sep}123 today`,
        `mod-123${sep}smith`, `bar${sep}123`]) {
        const out = strip(t);
        assert.ok(!out.includes("victim") && !out.includes("smith")
          && !out.includes("123"), `${t} -> ${out}`);
      }
      assert.equal(strip(`general${sep}aa`), `general${sep}aa`,
        `general${sep}aa`);
      assert.equal(strip(`general${sep}chat`), `general${sep}chat`,
        `general${sep}chat`);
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
      prose("zephyr essay visibility✂private discussed")]);
    visible.add("essay-sep");
    expectVisible(cases, visible, 80);
  });
});

describe("invisibles controls/spaces/combining/enclosing/FFFC/13430", () => {
  const invs = ["\u0000", "\u0001", "\u0002", "\u0003", "\u0004",
    "\u0005", "\u0006", "\u0007", "\u0008", "\u000b", "\u000c",
    "\u000e", "\u000f", "\u0010", "\u0011", "\u0012", "\u0013",
    "\u0014", "\u0015", "\u0016", "\u0017", "\u0018", "\u0019",
    "\u001a", "\u001b", "\u001c", "\u001d", "\u001e", "\u001f",
    "\u007f", "\u0080", "\u0081", "\u0082", "\u0083", "\u0084",
    "\u0085", "\u0086", "\u0087", "\u0088", "\u0089", "\u008a",
    "\u008b", "\u008c", "\u008d", "\u008e", "\u008f", "\u0090",
    "\u0091", "\u0092", "\u0093", "\u0094", "\u0095", "\u0096",
    "\u0097", "\u0098", "\u0099", "\u009a", "\u009b", "\u009c",
    "\u009d", "\u009e", "\u009f", "\u00a0", "\u1680", "\u2000",
    "\u2001", "\u2002", "\u2003", "\u2004", "\u2005", "\u2006",
    "\u2007", "\u2008", "\u2009", "\u200a", "\u2028", "\u2029",
    "\u202f", "\u205f", "\u3000", "\u0300", "\u0301", "\u0302",
    "\u0303", "\u0304", "\u0305", "\u0306", "\u0307", "\u0308",
    "\u0309", "\u030a", "\u030b", "\u030c", "\u030d", "\u030e",
    "\u030f", "\u0310", "\u0311", "\u0312", "\u0313", "\u0314",
    "\u0315", "\u0316", "\u0317", "\u0318", "\u0319", "\u031a",
    "\u031b", "\u031c", "\u031d", "\u031e", "\u031f", "\u0320",
    "\u0321", "\u0322", "\u0323", "\u0324", "\u0325", "\u0326",
    "\u0327", "\u0328", "\u0329", "\u032a", "\u032b", "\u032c",
    "\u032d", "\u032e", "\u032f", "\u0330", "\u0331", "\u0332",
    "\u0333", "\u0334", "\u0335", "\u0336", "\u0337", "\u0338",
    "\u0339", "\u033a", "\u033b", "\u033c", "\u033d", "\u033e",
    "\u033f", "\u0340", "\u0341", "\u0342", "\u0343", "\u0344",
    "\u0345", "\u0346", "\u0347", "\u0348", "\u0349", "\u034a",
    "\u034b", "\u034c", "\u034d", "\u034e", "\u034f", "\u0350",
    "\u0351", "\u0352", "\u0353", "\u0354", "\u0355", "\u0356",
    "\u0357", "\u0358", "\u0359", "\u035a", "\u035b", "\u035c",
    "\u035d", "\u035e", "\u035f", "\u0360", "\u0361", "\u0362",
    "\u0363", "\u0364", "\u0365", "\u0366", "\u0367", "\u0368",
    "\u0369", "\u036a", "\u036b", "\u036c", "\u036d", "\u036e",
    "\u036f", "\u0483", "\u0484", "\u0485", "\u0486", "\u0487",
    "\u0488", "\u0489", "\u0591", "\u0592", "\u05b0", "\u05b1",
    "\u05bc", "\u05bd", "\u05bf", "\u05c1", "\u05c2", "\u05c4",
    "\u05c5", "\u05c7", "\u0610", "\u0611", "\u0612", "\u0613",
    "\u0614", "\u0615", "\u0616", "\u0617", "\u0618", "\u0619",
    "\u061a", "\u064b", "\u064c", "\u064d", "\u064e", "\u064f",
    "\u0650", "\u0651", "\u0652", "\u0653", "\u0654", "\u0655",
    "\u0656", "\u0657", "\u0658", "\u0659", "\u065a", "\u065b",
    "\u065c", "\u065d", "\u065e", "\u065f", "\u0670", "\u06d6",
    "\u06d7", "\u06d8", "\u06d9", "\u06da", "\u06db", "\u06dc",
    "\u06df", "\u06e0", "\u06e1", "\u06e2", "\u06e3", "\u06e4",
    "\u06e7", "\u06e8", "\u06ea", "\u06eb", "\u06ec", "\u06ed",
    "\u0711", "\u0730", "\u0731", "\u074a", "\u07a6", "\u07b0",
    "\u07eb", "\u07fd", "\u0816", "\u0817", "\u0818", "\u0819",
    "\u081b", "\u081c", "\u081d", "\u081e", "\u081f", "\u0820",
    "\u0821", "\u0822", "\u0823", "\u0825", "\u0826", "\u0827",
    "\u0829", "\u082a", "\u082b", "\u082c", "\u082d", "\u0859",
    "\u085a", "\u085b", "\u08d3", "\u08e1", "\u08ff", "\u0900",
    "\u0901", "\u0902", "\u093a", "\u093c", "\u0941", "\u094d",
    "\u0951", "\u0952", "\u0953", "\u0954", "\u0962", "\u0963",
    "\u0981", "\u09bc", "\u09c1", "\u09cd", "\u09e2", "\u09e3",
    "\u0a01", "\u0a02", "\u0a3c", "\u0a41", "\u0a4d", "\u0a51",
    "\u0a70", "\u0a71", "\u0a75", "\u0a81", "\u0a82", "\u0abc",
    "\u0ac1", "\u0acd", "\u0ae2", "\u0ae3", "\u0b01", "\u0b3c",
    "\u0b3f", "\u0b41", "\u0b4d", "\u0b56", "\u0b62", "\u0b63",
    "\u0b82", "\u0bc0", "\u0bcd", "\u0c00", "\u0c3e", "\u0c40",
    "\u0c46", "\u0c4a", "\u0c55", "\u0c56", "\u0c62", "\u0c63",
    "\u0c81", "\u0cbc", "\u0cbf", "\u0cc6", "\u0ccc", "\u0ccd",
    "\u0ce2", "\u0ce3", "\u0d00", "\u0d01", "\u0d41", "\u0d4d",
    "\u0d62", "\u0d63", "\u0dca", "\u0dd2", "\u0dd4", "\u0dd6",
    "\u0e31", "\u0e34", "\u0e35", "\u0e36", "\u0e37", "\u0e38",
    "\u0e39", "\u0e3a", "\u0e47", "\u0e48", "\u0e49", "\u0e4a",
    "\u0e4b", "\u0e4c", "\u0e4d", "\u0e4e", "\u0eb1", "\u0eb4",
    "\u0eb5", "\u0eb6", "\u0eb7", "\u0eb8", "\u0eb9", "\u0ebb",
    "\u0ebc", "\u0ec8", "\u0ec9", "\u0eca", "\u0ecb", "\u0ecc",
    "\u0ecd", "\u0f18", "\u0f19", "\u0f35", "\u0f37", "\u0f39",
    "\u0f71", "\u0f72", "\u0f74", "\u0f7a", "\u0f7b", "\u0f7c",
    "\u0f7d", "\u0f80", "\u0f81", "\u0f84", "\u0f86", "\u0f87",
    "\u0f8d", "\u0f8e", "\u0f8f", "\u0f90", "\u0f91", "\u0f92",
    "\u0f93", "\u0f94", "\u0f95", "\u0f96", "\u0f97", "\u0f98",
    "\u0f99", "\u0f9a", "\u0f9b", "\u0f9c", "\u0f9d", "\u0f9e",
    "\u0f9f", "\u0fa0", "\u0fa1", "\u0fa2", "\u0fa3", "\u0fa4",
    "\u0fa5", "\u0fa6", "\u0fa7", "\u0fa8", "\u0fa9", "\u0faa",
    "\u0fab", "\u0fac", "\u0fad", "\u0fae", "\u0faf", "\u0fb0",
    "\u0fb1", "\u0fb2", "\u0fb3", "\u0fb4", "\u0fb5", "\u0fb6",
    "\u0fb7", "\u0fb8", "\u0fb9", "\u0fba", "\u0fbb", "\u0fbc",
    "\u0fbd", "\u0fbe", "\u0fbf", "\u0fc0", "\u0fc1", "\u0fc2",
    "\u0fc3", "\u0fc4", "\u0fc5", "\u0fc6", "\u0fc7", "\u0fc8",
    "\u0fc9", "\u0fca", "\u0fcb", "\u0fcc", "\u0fcd", "\u0fce",
    "\u0fcf", "\u0fd0", "\u0fd1", "\u0fd2", "\u0fd3", "\u0fd4",
    "\u0fd5", "\u0fd6", "\u0fd7", "\u0fd8", "\u0fd9", "\u0fda",
    "\u0fdb", "\u0fdc", "\u0fdd", "\u0fde", "\u0fdf", "\u0fe0",
    "\u0fe1", "\u0fe2", "\u0fe3", "\u0fe4", "\u0fe5", "\u0fe6",
    "\u0fe7", "\u0fe8", "\u0fe9", "\u0fea", "\u0feb", "\u0fec",
    "\u0fed", "\u0fee", "\u0fef", "\u0ff0", "\u0ff1", "\u0ff2",
    "\u0ff3", "\u0ff4", "\u0ff5", "\u0ff6", "\u0ff7", "\u0ff8",
    "\u0ff9", "\u0ffa", "\u0ffb", "\u0ffc", "\u0ffd", "\u0ffe",
    "\u0fff", "\u1ab0", "\u1ab1", "\u1ab2", "\u1ab3", "\u1ab4",
    "\u1ab5", "\u1ab6", "\u1ab7", "\u1ab8", "\u1ab9", "\u1aba",
    "\u1abb", "\u1abc", "\u1abd", "\u1abe", "\u1abf", "\u1ac0",
    "\u1ac1", "\u1ac2", "\u1ac3", "\u1ac4", "\u1ac5", "\u1ac6",
    "\u1ac7", "\u1ac8", "\u1ac9", "\u1aca", "\u1acb", "\u1acc",
    "\u1acd", "\u1ace", "\u1acf", "\u1ad0", "\u1ad1", "\u1ad2",
    "\u1ad3", "\u1ad4", "\u1ad5", "\u1ad6", "\u1ad7", "\u1ad8",
    "\u1ad9", "\u1ada", "\u1adb", "\u1adc", "\u1add", "\u1ade",
    "\u1adf", "\u1ae0", "\u1ae1", "\u1ae2", "\u1ae3", "\u1ae4",
    "\u1ae5", "\u1ae6", "\u1ae7", "\u1ae8", "\u1ae9", "\u1aea",
    "\u1aeb", "\u1aec", "\u1aed", "\u1aee", "\u1aef", "\u1af0",
    "\u1af1", "\u1af2", "\u1af3", "\u1af4", "\u1af5", "\u1af6",
    "\u1af7", "\u1af8", "\u1af9", "\u1afa", "\u1afb", "\u1afc",
    "\u1afd", "\u1afe", "\u1aff", "\u1dc0", "\u1dc1", "\u1dc2",
    "\u1dc3", "\u1dc4", "\u1dc5", "\u1dc6", "\u1dc7", "\u1dc8",
    "\u1dc9", "\u1dca", "\u1dcb", "\u1dcc", "\u1dcd", "\u1dce",
    "\u1dcf", "\u1dd0", "\u1dd1", "\u1dd2", "\u1dd3", "\u1dd4",
    "\u1dd5", "\u1dd6", "\u1dd7", "\u1dd8", "\u1dd9", "\u1dda",
    "\u1ddb", "\u1ddc", "\u1ddd", "\u1dde", "\u1ddf", "\u1de0",
    "\u1de1", "\u1de2", "\u1de3", "\u1de4", "\u1de5", "\u1de6",
    "\u1de7", "\u1de8", "\u1de9", "\u1dea", "\u1deb", "\u1dec",
    "\u1ded", "\u1dee", "\u1def", "\u1df0", "\u1df1", "\u1df2",
    "\u1df3", "\u1df4", "\u1df5", "\u1df6", "\u1df7", "\u1df8",
    "\u1df9", "\u1dfa", "\u1dfb", "\u1dfc", "\u1dfd", "\u1dfe",
    "\u1dff", "\u20d0", "\u20d1", "\u20d2", "\u20d3", "\u20d4",
    "\u20d5", "\u20d6", "\u20d7", "\u20d8", "\u20d9", "\u20da",
    "\u20db", "\u20dc", "\u20dd", "\u20de", "\u20df", "\u20e0",
    "\u20e1", "\u20e2", "\u20e3", "\u20e4", "\u20e5", "\u20e6",
    "\u20e7", "\u20e8", "\u20e9", "\u20ea", "\u20eb", "\u20ec",
    "\u20ed", "\u20ee", "\u20ef", "\u20f0", "\ufe20", "\ufe21",
    "\ufe22", "\ufe23", "\ufe24", "\ufe25", "\ufe26", "\ufe27",
    "\ufe28", "\ufe29", "\ufe2a", "\ufe2b", "\ufe2c", "\ufe2d",
    "\ufe2e", "\ufe2f", "\ufffc", "\ufffd", "\u3164", "\uffa0",
    "\u{13430}", "\u{13431}", "\u{13432}", "\u{13433}",
    "\u{13434}", "\u{13435}", "\u{13436}", "\u{13437}",
    "\u{13438}", "\u{13439}", "\u{1343a}", "\u{1343b}",
    "\u{1343c}", "\u{1343d}", "\u{1343e}", "\u{1343f}",
    "\u{1bca0}", "\u{1d165}", "\u{1d16d}", "\u{e0001}",
    "\u{e0020}", "\u{e0041}", "\u{e007f}", "\u{e0100}",
    "\u{e01ef}"];
  it("invisibles split names/channels whole", () => {
    for (const inv of invs) {
      for (const t of [`owner: victim${inv}smith`,
        `owner: victim ${inv}smith`, `owner: victim${inv} smith`,
        `owner:${inv}victim smith`, `own${inv}er: victim smith`,
        `owner: vic${inv}tim smith`, `@victim${inv}smith`,
        `by victim${inv}smith`, `chat:victim${inv}smith`,
        `victim${inv}smith`, `general${inv}123`,
        `user${inv}123`, `beadle: victim${inv}smith`,
        `bar${inv}123`]) {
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
      prose("zephyr essay visibility\u0001private discussed")]);
    visible.add("essay-inv");
    expectVisible(cases, visible, 80);
  });
});

describe("subkeys alpha4/Greek/Hebrew/metasyntactic/any-alpha parity", () => {
  // Structural decision: ANY alpha subkey governs. Alpha1-3
  // (abc/xyz/qaz) already governed arbitrarily; a 4-letter
  // cutoff made note restrictive while abcd would govern,
  // with no semantic distinction. Parity resolves the
  // conflict: note/comment/alpha/foo all name the value,
  // legit visible, bad hidden, every marker/home/form.
  const keys = ["abcd", "wxyz", "qwer", "asdf", "zxcv", "note",
    "word", "text", "data", "value", "item", "entry", "field",
    "slot", "index", "comment", "remark", "annotation",
    "description", "alpha", "beta", "gamma", "delta", "epsilon",
    "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu",
    "nu", "xi", "omicron", "pi", "rho", "sigma", "tau",
    "upsilon", "phi", "chi", "psi", "omega", "aleph", "bet",
    "gimel", "dalet", "he", "vav", "zayin", "het", "tet", "yod",
    "kaf", "lamed", "mem", "nun", "samekh", "ayin", "pe",
    "tsadi", "qof", "resh", "shin", "tav", "foo", "bar", "baz",
    "qux", "quux", "corge", "grault", "garply", "waldo", "fred",
    "plugh", "xyzzy", "thud", "googolplex", "centillion",
    "singleton", "doubleton", "triplet", "quadruplet",
    "quintuplet", "sextuplet", "septuplet", "octuplet",
    "nonuplet", "decuplet", "twins", "triplets", "quadruplets",
    "halfdozen", "longhundred", "smallgross", "qwertyuiop",
    "abcdefghij", "randomword", "something", "anything",
    "whatever", "ABCD", "Alpha", "Omega", "Aleph", "Foo",
    "Note", "Comment"];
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
    // note now governs both ways (was restrictive/ignored).
    cases.push(["note-src-bad", { data: NEUT(`"source":{"note":"user"}`) }]);
    cases.push(["note-src-leg", { data: NEUT(`"source":{"note":"system"}`) }]);
    visible.add("note-src-leg");
    cases.push(["note-vis-leg", { data: NEUT(`"visibility":{"note":"public"}`) }]);
    visible.add("note-vis-leg");
    cases.push(["note-vis-bad", { data: NEUT(`"visibility":{"note":"private"}`) }]);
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
    for (const k of ["abcd", "alpha", "omega", "aleph", "foo",
      "note", "comment", "qwertyuiop"]) {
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

describe("blank bracket technical/control/whitespace/separator/invisible", () => {
  it("mixed/blank-line bracket+technical chains govern; essay visible", () => {
    const cases = [];
    const visible = new Set();
    const mids = ["\n\n⌘>", "\n\n⌥>", "\n\n⌦>", "\n\n⌫>", "\n\n⌬>",
      "\n\n⌭>", "\n\n⎀>", "\n\n⎁>", "\n\n⏀>", "\n\n⏁>", "\n\n⏂>",
      "\n\n⏃>", "\n\n⏄>", "\n\n⏅>", "\n\n⏆>", "\n\n⏇>", "\n\n⏈>",
      "\n\n⏉>", "\n\n⏊>", "\n\n⏋>", "\n\n⏌>", "\n\n⏍>", "\n\n⏎>",
      "\n\n⏏>", "\n\n⏐>", "\n\n⏑>", "\n\n⏒>", "\n\n⏓>", "\n\n⏔>",
      "\n\n⏕>", "\n\n⏖>", "\n\n⏗>", "\n\n⏘>", "\n\n⏙>", "\n\n⏚>",
      "\n\n⏛>", "\n\n⏜>", "\n\n⏝>", "\n\n⏞>", "\n\n⏟>", "\n\n⏠>",
      "\n\n⏡>", "\n\n⏢>", "\n\n⏣>", "\n\n⏤>", "\n\n⏥>", "\n\n⏦>",
      "\n\n⏧>", "\n\n⏨>", "\n\n⏩>", "\n\n⏪>", "\n\n⏫>", "\n\n⏬>",
      "\n\n⏭>", "\n\n⏮>", "\n\n⏯>", "\n\n⏰>", "\n\n⏱>", "\n\n⏲>",
      "\n\n⏳>", "\n\n⏴>", "\n\n⏵>", "\n\n⏶>", "\n\n⏷>", "\n\n⏸>",
      "\n\n⏹>", "\n\n⏺>", "\n\n⏻>", "\n\n⏼>", "\n\n⏽>", "\n\n⏾>",
      "\n\n⏿>", "\n\n␀>", "\n\n␁>", "\n\n␂>", "\n\n␃>", "\n\n␄>",
      "\n\n␅>", "\n\n␆>", "\n\n␇>", "\n\n␈>", "\n\n␉>", "\n\n␊>",
      "\n\n␋>", "\n\n␌>", "\n\n␍>", "\n\n␎>", "\n\n␏>", "\n\n␐>",
      "\n\n␑>", "\n\n␒>", "\n\n␓>", "\n\n␔>", "\n\n␕>", "\n\n␖>",
      "\n\n␗>", "\n\n␘>", "\n\n␙>", "\n\n␚>", "\n\n␛>", "\n\n␜>",
      "\n\n␝>", "\n\n␞>", "\n\n␟>", "\n\n␠>", "\n\n␡>", "\n\n␢>",
      "\n\n␣>", "\n\n␤>", "\n\n␥>", "\n\n␦>", "\n\n␧>",
      "\n\n[⌘]>", "\n\n[␣]>", "\n\n[␤]>", "\n\n[⏎]>",
      "\n\n⌘[>", "\n\n␣[>", "\n\n[\n\n⌘>", "\n\n⌘\n\n>",
      "\n\n>\n\n⌘", "\n\n[ ]>", "\n\n[\t]>", "\n\n[\u00a0]>",
      "\n\n[\u2003]>", "\n\n[\u3000]>", "\n\n[✂]>", "\n\n[$]>",
      "\n\n[€]>", "\n\n[∀]>", "\n\n[①]>", "\n\n[ⓐ]>",
      "\n\n[\u0001]>", "\n\n[\u0301]>", "\n\n[\u20e3]>",
      "\n\n[\ufffc]>", "\n\n[\u{13430}]>", "\n\n[\ufeff]>",
      "\n\n[\u200b]>", "\n\n(⌘)>", "\n\n{␣}>", "\n\n<✂>>",
      "\n\n⌘", "\n\n␣", "\n\n␤", "\n\n✂", "\n\n$", "\n\n€",
      "\n\n∀", "\n\n①", "\n\nⓐ", "\n\n\u0001", "\n\n\u0301",
      "\n\n\ufffc", "\n\n\u{13430}", "\n\n[⌘]", "\n\n[␣]",
      "\n\n(⌘)", "\n\n{␣}", "\n\n⌘[]", "\n\n[]⌘", "\n\n[⌘>]>",
      "\n\n>⌘]>", "\n\n[>>⌘", "\n\n>>⌘]", "\u0085\u0085⌘>",
      "\u00a0\u00a0[>", "\u2003\u2003[>", "\u3000\u3000[>",
      "\n\n\u0001[>", "\n\n\u0301[>", "\n\n\ufffc[>",
      "\n\n\u{13430}[>", "\n\n✂[>", "\n\n$[>", "\n\n€[>",
      "\n\n∀[>", "\n\n①[>", "\n\nⓐ[>"];
    for (const [m, bad, leg] of MARKERS) {
      mids.forEach((mid, i) => {
        cases.push([`${m}|${i}|bad`, prose(`zephyr\n${m}${mid}${bad}`)]);
        cases.push([`${m}|${i}|leg`, prose(`zephyr\n${m}${mid}${leg}`)]);
        visible.add(`${m}|${i}|leg`);
      });
    }
    for (const [id, s] of [
      ["essay-tech", "zephyr essay visibility\n\n⌘>private discussed"],
      ["essay-ctrl", "zephyr essay visibility\n\n␣>private discussed"],
      ["essay-sep2", "zephyr essay visibility\n\n✂>private discussed"],
    ]) {
      cases.push([id, prose(s)]);
      visible.add(id);
    }
    expectVisible(cases, visible, 80);
  });
});

describe("legit crc/adler/fnv/murmur/sha3/blake/ripemd/cid digests", () => {
  const hex = (n) => "0123456789abcdef".repeat(Math.ceil(n / 16)).slice(0, n);
  it("digest forms preserved under digest keys", () => {
    const cid0 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
    const cid1 = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
    const forms = [
      ["crc32", hex(8)], ["crc32", "crc32:" + hex(8)],
      ["adler32", hex(8)], ["adler32", "adler32:" + hex(8)],
      ["fnv", hex(8)], ["fnv1a", hex(16)], ["fnv1a64", hex(16)],
      ["murmur", hex(8)], ["murmur3", hex(32)],
      ["xxhash", hex(16)], ["xxhash64", hex(16)],
      ["sha3", hex(64)], ["sha3256", hex(64)],
      ["sha3-256", hex(64)], ["blake2b", hex(128)],
      ["blake2s", hex(64)], ["blake3", hex(64)],
      ["ripemd160", hex(40)], ["keccak256", hex(64)],
      ["cid", cid0], ["cid", cid1], ["ipfs", cid1],
      ["fingerprint", hex(8)], ["fingerprint", hex(16)],
      ["fingerprint", "crc32:" + hex(8)],
      ["fingerprint", "sha3-256:" + hex(64)],
      ["multihash", "1220" + hex(64)],
    ];
    for (const k of ["v", "hash", "digest", "checksum",
      "fingerprint", "crc32", "adler32", "fnv1a", "murmur3",
      "sha3", "blake2b", "blake3", "ripemd160", "cid"]) {
      for (const val of [hex(8), hex(16), hex(32), hex(40),
        hex(48), hex(56), hex(64), hex(72), hex(80), hex(96),
        hex(128),
        "crc32:" + hex(8), "CRC32:" + hex(8), "crc32=" + hex(8),
        "crc-32:" + hex(8), "adler32:" + hex(8),
        "adler-32:" + hex(8), "fnv:" + hex(8),
        "fnv1:" + hex(8), "fnv1a:" + hex(8),
        "fnv1a32:" + hex(8), "fnv1a64:" + hex(16),
        "fnv1a128:" + hex(32), "murmur:" + hex(8),
        "murmur2:" + hex(16), "murmur3:" + hex(8),
        "murmur3-128:" + hex(32), "xxhash32:" + hex(8),
        "xxhash64:" + hex(16), "xxhash128:" + hex(32),
        "cityhash64:" + hex(16), "farmhash64:" + hex(16),
        "wyhash:" + hex(16), "siphash:" + hex(16),
        "md5sha1:" + hex(72), "md5-sha1:" + hex(72),
        "sha1md5:" + hex(72),
        "sha3-224:" + hex(56), "sha3-256:" + hex(64),
        "sha3-384:" + hex(96), "sha3-512:" + hex(128),
        "sha3256:" + hex(64), "keccak256:" + hex(64),
        "keccak-256:" + hex(64), "shake128:" + hex(32),
        "shake256:" + hex(64),
        "blake2b:" + hex(128), "blake2b-512:" + hex(128),
        "blake2b-256:" + hex(64), "blake2s:" + hex(64),
        "blake2s-256:" + hex(64), "blake3:" + hex(64),
        "ripemd128:" + hex(32), "ripemd160:" + hex(40),
        "ripemd-160:" + hex(40), "ripemd256:" + hex(64),
        "ripemd320:" + hex(80), "whirlpool:" + hex(128),
        "tiger:" + hex(48), "md4:" + hex(32), "md2:" + hex(32),
        "sm3:" + hex(64), "gost:" + hex(64),
        "streebog256:" + hex(64), "streebog512:" + hex(128),
        "fingerprint:" + hex(8), "fingerprint:" + hex(64),
        cid0, cid1, "ipfs://" + cid1, "/ipfs/" + cid1,
        "cid:" + cid1, "1220" + hex(64)]) {
        assert.deepEqual(stripIdentityFields({ [k]: val }),
          { [k]: val }, `${k} ${val.slice(0, 24)}`);
      }
      assert.deepEqual(
        stripIdentityFields({ outer: { [k]: "crc32:" + hex(8) } }),
        { outer: { [k]: "crc32:" + hex(8) } }, k);
      assert.equal(
        stripIdentityFields({ v: JSON.stringify({ [k]: "sha3-256:" + hex(64) }) }).v,
        JSON.stringify({ [k]: "sha3-256:" + hex(64) }), k);
      assert.deepEqual(
        stripIdentityFields({ [k]: ["crc32:" + hex(8), cid1] }),
        { [k]: ["crc32:" + hex(8), cid1] }, k);
    }
    for (const [k, val] of forms) {
      assert.deepEqual(stripIdentityFields({ [k]: val }),
        { [k]: val }, `${k} ${val.slice(0, 24)}`);
    }
    // Colon/space/dash byte fingerprint + PGP grouped + SSH.
    const bytes = (n, sep) => Array.from({ length: n },
      (_, i) => (i * 7 % 256).toString(16).padStart(2, "0")).join(sep);
    for (const val of [bytes(4, ":"), bytes(8, ":"),
      bytes(16, ":"), bytes(20, ":"), bytes(32, ":"),
      bytes(16, " "), bytes(20, "-"), bytes(16, ".")]) {
      assert.deepEqual(stripIdentityFields({ fingerprint: val }),
        { fingerprint: val }, val.slice(0, 24));
    }
    const pgp = hex(40).toUpperCase().replace(/(.{4})/g, "$1 ").trim();
    assert.deepEqual(stripIdentityFields({ fingerprint: pgp }),
      { fingerprint: pgp });
    const ssh = "SHA256:" + "A".repeat(43);
    assert.deepEqual(stripIdentityFields({ fingerprint: ssh }),
      { fingerprint: ssh });
    // Tail / short / mismatched / non-digest key still redacts.
    assert.ok(!strip("crc32:" + hex(8) + " smith").includes("smith"));
    assert.ok(!strip("sha3-256:" + hex(64) + " smith").includes("smith"));
    assert.notEqual(stripIdentityFields({ hash: "crc32:abc123456" }).hash,
      "crc32:abc123456");
    assert.notEqual(stripIdentityFields({ hash: "sha3-256:" + hex(32) }).hash,
      "sha3-256:" + hex(32));
    assert.equal(stripIdentityFields({ owner: "crc32:" + hex(8) }).owner,
      undefined);
    assert.equal(stripIdentityFields({ fingerprint: "victim" }).fingerprint,
      undefined);
    assert.equal(stripIdentityFields({ cid: "victim" }).cid, undefined);
  });
});
