// MCP re-audit 11 fix pins: padded prefix-segment keys past the
// decode cap, channel short-suffix gate, prose YAML-newline /
// hyphen / td-nested / ns-pipe / source-name forms, strip
// by-verb/owner/alternating/bare/email/root forms, quarantine
// entities, small-JSON CPU work accounting + cache parity, and
// structural source/machine vocabulary (unknown soft-restricts,
// known legit allowlist).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { searchDtus } from "../lib/cross-lens-discovery.js";
import { stripIdentityFields, isIdentityFieldKey, redactChannelName }
  from "../lib/mcp-public-tools.js";
import { dtuCandidateFromRow, privateDtuHiddenFrom, dtuMarkerProjection }
  from "../lib/dtu-read-access.js";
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
      creator_id: r.creator === null ? null : "victim",
      owner_user_id: r.owner === null ? null : "victim",
      data: r.data ?? null, content: r.content ?? null,
      body_json: null, metadata_json: null, meta_json: null,
      tags_json: r.tags_json ?? null, visibility: r.visibility ?? null,
      privacy: null, scope: r.scope ?? null, federation_tier: null,
      source: r.source ?? null, machine_kind: r.machine_kind ?? null,
      lens_id: "math",
      created_at: `2026-01-01T00:${String(i % 60).padStart(2, "0")}:00`,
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
const big = (head, inner) =>
  `{${head},"pad":"${pad(300000)}",${inner},"human":{"summary":"zephyr"}}`;
const small = (head, inner) => `{${head},${inner},"human":{"summary":"zephyr"}}`;
const PUB = `"scope":"global","visibility":"public"`;
const NEUT = `"scope":"global"`;
const hidden = (data, who = null) => privateDtuHiddenFrom(
  dtuCandidateFromRow({ data, creator_id: "victim", owner_user_id: "victim" }), who);

describe("padded prefix segment trailing canonicalisation past decode cap", () => {
  it("foo+pad9000+marker hides small+big, owner reads; short pad parity", () => {
    const prefixes = [
      ["foo-bang", "foo" + "!".repeat(9000)],
      ["foo-dot", "foo" + ".".repeat(9000)],
      ["foo-slash", "foo" + "/".repeat(9000)],
      ["foo-pipe", "foo" + "|".repeat(9000)],
      ["longprefix", "a".repeat(9000) + "!"],
      ["ns-bang", "ns" + "!".repeat(9000)],
      ["foo-short", "foo!"],
      ["foo-colon", "foo:"],
    ];
    const cases = [];
    for (const [name, pre] of prefixes) {
      const forms = [
        [`vis-${name}`, PUB, `${JSON.stringify(pre + "visibility")}:"private"`],
        [`scope-${name}`, PUB, `${JSON.stringify(pre + "scope")}:"closed"`],
        [`status-${name}`, PUB, `${JSON.stringify(pre + "status")}:"closed"`],
        [`tags-${name}`, PUB, `${JSON.stringify(pre + "tags")}:[${JSON.stringify("quarantine:x")}]`],
        [`src-${name}`, NEUT, `${JSON.stringify(pre + "source")}:"human"`],
        [`mach-${name}`, NEUT, `${JSON.stringify(pre + "machine")}:"code"`],
        [`machk-${name}`, NEUT, `${JSON.stringify(pre + "machine_kind")}:"snippet"`],
        [`kind-${name}`, NEUT, `"machine":${JSON.stringify({ [pre + "kind"]: "code" })}`],
        [`type-${name}`, NEUT, `"source":${JSON.stringify({ [pre + "type"]: "human" })}`],
      ];
      for (const [id, head, inner] of forms) {
        cases.push([`b-${id}`, { data: big(head, inner) }]);
        cases.push([`s-${id}`, { data: small(head, inner) }]);
      }
    }
    // Escaped pad between prefix segment and marker.
    const esc = `"foo${"\\u0021".repeat(9000)}visibility":"private"`;
    cases.push(["b-escpre", { data: big(PUB, esc) }]);
    cases.push(["s-escpre", { data: small(PUB, esc) }]);
    cases.push(["ok", { data: big(PUB, `"x":1`) }]);
    for (let at = 0; at < cases.length; at += 80) {
      const chunk = cases.slice(at, at + 80);
      const db = mkDb(chunk);
      assert.deepEqual(searchIds(db, null),
        chunk.some(([id]) => id === "ok") ? ["ok"] : []);
      assert.deepEqual(searchIds(db, "attacker"),
        chunk.some(([id]) => id === "ok") ? ["ok"] : []);
      assert.equal(searchIds(db, "victim").length, chunk.length);
      db.close();
    }
  });
  it("padded prefix owner keys: owner reads own small+big, others hidden", () => {
    for (const pre of ["foo" + "!".repeat(9000), "a".repeat(9000) + "!",
      "foo!", "ns" + ".".repeat(9000)]) {
      for (const make of [big, small]) {
        const data = make(`"scope":"personal"`,
          `${JSON.stringify(pre + "owner_id")}:"victim"`);
        const cand = dtuCandidateFromRow(
          { data, creator_id: null, owner_user_id: null });
        assert.equal(privateDtuHiddenFrom(cand, null), true);
        assert.equal(privateDtuHiddenFrom(cand, "victim"), false,
          `owner parity ${pre.slice(0, 12)}`);
        assert.equal(privateDtuHiddenFrom(cand, "attacker"), true);
      }
    }
  });
  it("letter-padded visibility+xxxx is NOT a marker (state semantics)", () => {
    // A letter-glued key names a different field: it neither
    // restricts nor publishes, small or big. Documented pin.
    for (const k of ["visibilityxxxx", "visibility" + "x".repeat(9000),
      "foovisibility", "scopexxxx", "statusxxxx"]) {
      const val = k.startsWith("visibility") || k.startsWith("foo")
        ? "private" : "closed";
      const inner = `${JSON.stringify(k)}:"${val}"`;
      assert.equal(hidden(small(PUB, inner)), false, `small ${k.slice(0, 16)}`);
      assert.equal(hidden(big(PUB, inner)), false, `big ${k.slice(0, 16)}`);
    }
    // Letter-padded owner key grants no claim either.
    const data = small(`"scope":"personal"`, `"owner_idxxxx":"victim"`);
    const cand = dtuCandidateFromRow(
      { data, creator_id: null, owner_user_id: null });
    assert.equal(privateDtuHiddenFrom(cand, "victim"), true);
    assert.equal(privateDtuHiddenFrom(cand, null), true);
  });
});

function timelineDb() {
  const db = new Database(":memory:");
  const now = Math.floor(Date.now() / 1000);
  db.exec(`CREATE TABLE event_timeline_log (id INTEGER, channel TEXT, world_id TEXT,
      actor_kind TEXT, actor_id TEXT, payload_json TEXT, created_at INTEGER);
    CREATE TABLE dtus (id TEXT, type TEXT, title TEXT, data TEXT, body_json TEXT,
      content TEXT, creator_id TEXT, tier TEXT, created_at TEXT);
    CREATE TABLE worlds (id TEXT, status TEXT, visibility TEXT, owner_id TEXT);
    CREATE TABLE ugc_worlds (world_id TEXT, status TEXT, visibility TEXT, author_user_id TEXT);`);
  return { db, now, ins: db.prepare("INSERT INTO event_timeline_log VALUES (?,?,?,?,?,?,?)") };
}
function timelineHandlers() {
  const h = new Map();
  registerEventTimelineMacros((d, a, fn) => h.set(a, fn), { listRecent, stats });
  return h;
}

describe("channel short suffix gate: generic first segment only", () => {
  const bad = ["victim:aa", "victim:a", "victim:ab", "smith:zz", "foo:aa",
    "victim.aa", "victim/aa", "ab:cd"];
  const legit = ["chan:aa", "chat:aa", "general:aa", "support:aa",
    "room:ab", "general", "chat:message"];
  it("redact whole; legit generic/legit first preserved", () => {
    for (const c of bad) {
      const out = redactChannelName(c);
      assert.notEqual(out, c, c);
      assert.ok(!out.includes("victim") && !out.includes("smith"), `${c} -> ${out}`);
    }
    for (const c of legit) assert.equal(redactChannelName(c), c, c);
  });
  it("oracle uniform search/stats/recent/export; legit counts", async () => {
    const { db, now, ins } = timelineDb();
    [...bad, ...legit].forEach((c, i) =>
      ins.run(i + 1, c, null, "user", "victim",
        JSON.stringify({ text: "hello" }), now));
    const h = timelineHandlers();
    const authed = { db, actor: { userId: "attacker" } };
    const st = await h.get("stats")(authed, {});
    assert.ok(!JSON.stringify(st).includes("victim"), JSON.stringify(st.channels));
    assert.ok(!JSON.stringify(st).includes("smith"), "smith redacted");
    for (const c of legit) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 1, c);
    }
    for (const c of bad) {
      assert.equal((await h.get("search")(authed,
        { query: "hello", channels: [c] })).count, 0, `search ${c}`);
      assert.equal((await h.get("stats")(authed,
        { channels: [c] })).total, 0, `stats ${c}`);
      assert.equal((await h.get("recent")(authed,
        { channels: [c] })).count, 0, `recent ${c}`);
      assert.equal((await h.get("exportEvents")(authed,
        { format: "json", channels: [c] })).count, 0, `export ${c}`);
    }
    db.close();
  });
});

describe("prose YAML newline, hyphen, td nested, ns pipe, source name", () => {
  const mk = (id, content) => [id, { type: "text", content_type: "text", content }];
  const cases = [
    mk("p-yaml-indent", "zephyr\nvisibility:\n  private"),
    mk("p-yaml-bare", "zephyr\nvisibility:\nprivate"),
    mk("p-yaml-list", "zephyr\nvisibility:\n- private"),
    mk("p-yaml-quoted", 'zephyr\nvisibility:\n  "private"'),
    mk("p-yaml-scope", "zephyr\nscope:\n  closed"),
    mk("p-yaml-source", "zephyr\nsource:\n  type: user"),
    mk("p-yaml-source2", "zephyr\nsource:\n  user"),
    mk("p-yaml-machine", "zephyr\nmachine:\n  kind: code_snippet"),
    mk("p-yaml-tags", "zephyr\ntags:\n  - quarantine:x"),
    mk("p-hyphen-vis", "zephyr\nvisibility-private"),
    mk("p-hyphen-scope", "zephyr\nscope-closed"),
    mk("p-hyphen-status", "zephyr\nstatus-closed"),
    mk("p-hyphen-source", "zephyr\nsource-user"),
    mk("p-td-b", "zephyr\n<td><b>visibility</b></td><td><b>private</b></td>"),
    mk("p-td-b2", "zephyr\n<td>visibility</td><td><b>private</b></td>"),
    mk("p-td-span", "zephyr\n<tr><td><span>visibility</span></td><td><span>private</span></td></tr>"),
    mk("p-ns-pipe", "zephyr\nns|visibility: private"),
    mk("p-ns-pipe2", "zephyr\nns|visibility|private"),
    mk("p-source-name", "zephyr\nsource name=user"),
    mk("p-source-name2", "zephyr\nsource name: user"),
    mk("p-source-name3", "zephyr\nsource (name: user)"),
    mk("p-machine-name", "zephyr\nmachine name=code_snippet"),
    mk("p-essay-hyphen", "zephyr essay we discussed visibility-private in class today"),
    mk("p-essay-yaml", "zephyr essay we discussed visibility:\nprivate in class today"),
    mk("p-essay-ns", "zephyr essay we discussed ns|visibility: private in class"),
    mk("p-legit-yaml", "zephyr\nvisibility:\n  public"),
    mk("p-legit-hyphen", "zephyr\nvisibility-open"),
    mk("p-legit-source", "zephyr\nsource name=system"),
    mk("p-legit", "zephyr open prose with no markers\n"),
  ];
  it("structured hide anon; essay/legit visible; owner reads", () => {
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null),
      ["p-essay-hyphen", "p-essay-ns", "p-essay-yaml", "p-legit",
        "p-legit-hyphen", "p-legit-source", "p-legit-yaml"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("strip by-verbs/owner/alternating/bare/email/roots", () => {
  it("by-verbs: legit second, single, irregular, case, spacing, tab", () => {
    const texts = ["danced by victim general", "danced by victim today",
      "sung by victim", "sang by victim", "runs by victim",
      "wrote by victim", "DANCED BY victim smith",
      "Danced By victim smith", "danced\tby\tvictim smith",
      "danced  by  victim", "danced by Victim Smith",
      "danced\u00a0by\u00a0victim smith", "glorped by victim"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("Victim")
        && !out.includes("smith") && !out.includes("Smith"),
        `${JSON.stringify(t)} -> ${out}`);
    }
    // Legit second word survives the redaction.
    assert.ok(stripIdentityFields({ v: "danced by victim today" }).v
      .includes("today"));
    for (const t of ["passed by noon", "step by step guide",
      "written by hand", "hosted by Aurora", "created by Aurora",
      "travel by train", "stand by me"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
  it("owner/author case, two-word, no-colon, tab, legit second", () => {
    const texts = ["OWNER: victim smith", "Owner victim smith",
      "AUTHOR victim", "owner\tvictim smith", "author  victim smith",
      "owner victim", "Owner: Victim Smith", "creator victim smith"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("Victim")
        && !out.includes("smith") && !out.includes("Smith"),
        `${JSON.stringify(t)} -> ${out}`);
    }
    const legitSecond = stripIdentityFields({ v: "owner victim general" }).v;
    assert.ok(!legitSecond.includes("victim")
      && legitSecond.includes("general"), legitSecond);
    for (const t of ["user guide", "owner guide", "author guide"]) {
      assert.equal(stripIdentityFields({ v: t }).v, t, `legit ${t}`);
    }
  });
  it("alternating chat/dm trailing name; bare @ newline/NBSP; dm =; actor ; id", () => {
    const texts = ["chat dm chat dm victim smith",
      "dm chat dm victim smith", "chat dm victim smith",
      "chat:victim smith", "dm=victim smith",
      "@\nvictim", "@\u00a0victim", "@ \n victim",
      "dm = victim", "dm= victim", "dm =victim",
      "actor ; id: victim", "actor; id victim", "actor ;id: victim",
      "user ; id: victim"];
    for (const t of texts) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(!out.includes("victim") && !out.includes("smith"),
        `${JSON.stringify(t)} -> ${out}`);
    }
    for (const t of ["@\ngeneral", "@\u00a0general", "dm = general"]) {
      const out = stripIdentityFields({ v: t }).v;
      assert.ok(out.includes("general"), `legit ${JSON.stringify(t)} -> ${out}`);
    }
  });
  it("email invisibles U+061C/FE00/034F/00AD/tag redact whole", () => {
    const invs = ["\u061c", "\ufe00", "\u034f", "\u00ad", "\u{E0001}",
      "\u{E0100}", "\ufe0f"];
    for (const inv of invs) {
      for (const t of [`alice${inv}@example.com`, `alice@${inv}example.com`,
        `alice@exam${inv}ple.com`, `ali${inv}ce@example.com`,
        `alice@example${inv}.com`]) {
        const out = stripIdentityFields({ v: t }).v;
        assert.ok(!out.includes("alice") && !out.includes("example")
          && !out.includes("xample") && !out.includes("ple.com"),
          `${JSON.stringify(t)} -> ${JSON.stringify(out)}`);
      }
    }
  });
  it("glued roots + plurals strip; banking/taxonomy legit", () => {
    const keys = ["heartdisease", "heartdiseases", "heartfailure",
      "heartfailures", "mentaldisorder", "mentaldisorders",
      "mentalbreakdown", "mentalbreakdowns", "healthdisease",
      "heartDisease", "mentalDisorder"];
    const payload = { text: "hi" };
    for (const k of keys) payload[k] = "VICTIMVAL";
    assert.deepEqual(Object.keys(stripIdentityFields(payload)), ["text"]);
    for (const k of keys) assert.equal(isIdentityFieldKey(k), true, k);
    for (const k of ["banking", "taxonomy", "taxidermy", "breakdown",
      "failure", "biography", "title"]) {
      assert.equal(isIdentityFieldKey(k), false, `legit ${k}`);
      assert.equal(stripIdentityFields({ [k]: "Aurora" })[k], "Aurora", k);
    }
  });
});

describe("quarantine entity &#113; and no-semicolon", () => {
  it("entity forms hide small+big+tags_json+prose; legit tag visible", () => {
    const tags = ["&#113;uarantine:x", "&#113uarantine:x",
      "&#x71;uarantine:x", "&#x71uarantine:x",
      "&#113;&#117;arantine:x", "q&#117;arantine:x"];
    const cases = [];
    tags.forEach((tag, j) => {
      cases.push([`s-q${j}`, { data: small(PUB, `"tags":[${JSON.stringify(tag)}]`) }]);
      cases.push([`b-q${j}`, { data: big(PUB, `"tags":[${JSON.stringify(tag)}]`) }]);
      cases.push([`t-q${j}`, { data: small(PUB, `"x":1`),
        tags_json: JSON.stringify([tag]) }]);
      cases.push([`p-q${j}`, { type: "text", content_type: "text",
        content: `zephyr\ntags: [${tag}]` }]);
    });
    // Entity straddling the 64KB raw-scan chunk boundary.
    const boundary = `["${pad(65530, " ")}&#113;uarantine:x"]`;
    cases.push(["t-boundary", { data: small(PUB, `"x":1`), tags_json: boundary }]);
    cases.push(["ok", { data: small(PUB, `"tags":["&#113;uality:x"]`) }]);
    const db = mkDb(cases);
    assert.deepEqual(searchIds(db, null), ["ok"]);
    assert.equal(searchIds(db, "victim").length, cases.length);
    db.close();
  });
});

describe("CPU small-JSON work charged, starved fail-closed, cache parity", () => {
  const floodData = `{"scope":"global","visibility":"public","x":"${'\\"'.repeat(50000)}","human":{"summary":"zephyr"}}`;
  it("starved small-JSON quote flood deadline-exceeded + hidden; fresh visible", () => {
    const starved = dtuCandidateFromRow(
      { data: floodData, creator_id: "victim", owner_user_id: "victim" },
      undefined, { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starved._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(starved, null), true);
    assert.equal(privateDtuHiddenFrom(starved, "victim"), false);
    const fresh = dtuCandidateFromRow(
      { data: floodData, creator_id: "victim", owner_user_id: "victim" });
    assert.equal(privateDtuHiddenFrom(fresh, null), false);
    assert.ok(fresh._workTokens > 100, `work counted ${fresh._workTokens}`);
    // Many-keys small JSON flood charged too.
    const manyKeys = "{" + Array.from({ length: 20000 },
      (_, i) => `"k${i}":"v"`).join(",")
      + `,"scope":"global","visibility":"public"}`;
    const starved2 = dtuCandidateFromRow(
      { data: manyKeys, creator_id: "victim", owner_user_id: "victim" },
      undefined, { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starved2._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(starved2, null), true);
  });
  it("cache parity: cached candidate charges same work starved", () => {
    const db = mkDb([["c1", { data: floodData }]]);
    const projection = dtuMarkerProjection(new Set(COLS), "");
    const fresh = projection.verify(db, "c1", {});
    assert.equal(privateDtuHiddenFrom(fresh, null), false);
    assert.ok(fresh._workTokens > 100, `cached work ${fresh._workTokens}`);
    const starvedCached = projection.verify(db, "c1",
      { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starvedCached._deadlineExceeded, true);
    assert.equal(privateDtuHiddenFrom(starvedCached, null), true);
    db.close();
    // Starved first: no cache poison, fresh verify visible.
    const db2 = mkDb([["c2", { data: floodData }]]);
    const proj2 = dtuMarkerProjection(new Set(COLS), "");
    const starved = proj2.verify(db2, "c2",
      { workBudget: { bytes: 1e12, tokens: 10 } });
    assert.equal(starved._deadlineExceeded, true);
    assert.equal(proj2.cacheStats().entries, 0);
    assert.equal(privateDtuHiddenFrom(proj2.verify(db2, "c2", {}), null), false);
    db2.close();
  });
});

describe("source/machine structural vocabulary", () => {
  const srcHidden = ["banana", "individual", "customer", "client",
    "employee", "student", "patient", "visitor", "guest",
    "contributor", "editor", "writer", "artist", "developer",
    "operator", "admin", "owner", "subscriber", "account",
    "profile", "identity", "person", "human", "member", "author",
    "creator", "manual", "uploaded", "end-user", "personal",
    "private", "user"];
  const srcLegit = ["system", "feed", "api", "model", "solver",
    "compute", "import", "machine", "generated", "ai", "llm",
    "seed", "deterministic", "sensor", "template", "scheduled",
    "autonomous", "oracle", "pipeline", "service", "server",
    "platform", "engine", "kernel", "simulation", "sync",
    "archive", "dataset", "database", "crawler", "cron", "worker",
    "runtime", "public", "global", "open", "published",
    "ollama", "github-api", "crossref-feed"];
  const machHidden = ["banana", "script", "program", "executable",
    "binary", "repository", "repo", "sourcecode", "codebase",
    "file", "document", "notebook", "code", "snippet", "snapshot",
    "user-code", "private-code"];
  const machLegit = ["model", "system", "solver", "compute", "engine",
    "kernel", "simulation", "simulator", "runtime", "pipeline",
    "service", "server", "platform", "tool", "utility", "brain",
    "oracle", "sensor", "device", "hardware", "deterministic",
    "generated", "ai", "llm"];
  it("unknown/synonym source+machine soft-hide neutral small+big", () => {
    const cases = [];
    for (const v of srcHidden) {
      cases.push([`src-${v}`, { data: small(NEUT, `"source":"${v}"`) }]);
      cases.push([`srcb-${v}`, { data: big(NEUT, `"source":"${v}"`) }]);
    }
    for (const v of machHidden) {
      cases.push([`mach-${v}`, { data: small(NEUT, `"machine":"${v}"`) }]);
      cases.push([`machb-${v}`, { data: big(NEUT, `"machine":"${v}"`) }]);
    }
    for (const v of srcLegit) {
      cases.push([`ok-src-${v}`, { data: small(NEUT, `"source":"${v}"`) }]);
    }
    for (const v of machLegit) {
      cases.push([`ok-mach-${v}`, { data: small(NEUT, `"machine":"${v}"`) }]);
    }
    cases.push(["ok", { data: small(NEUT, `"x":1`) }]);
    for (let at = 0; at < cases.length; at += 80) {
      const chunk = cases.slice(at, at + 80);
      const db = mkDb(chunk);
      const want = chunk.map(([id]) => id)
        .filter((id) => id.startsWith("ok")).sort();
      assert.deepEqual(searchIds(db, null), want);
      assert.equal(searchIds(db, "victim").length, chunk.length);
      db.close();
    }
  });
  it("soft: published exempts unknown source/machine; columns too", () => {
    assert.equal(hidden(small(PUB, `"source":"banana"`)), false);
    assert.equal(hidden(small(PUB, `"machine":"script"`)), false);
    assert.equal(hidden(big(PUB, `"source":"individual"`)), false);
    const colSrc = dtuCandidateFromRow({ data: small(NEUT, `"x":1`),
      source: "banana", creator_id: "victim", owner_user_id: "victim" });
    assert.equal(privateDtuHiddenFrom(colSrc, null), true);
    assert.equal(privateDtuHiddenFrom(colSrc, "victim"), false);
    const colMach = dtuCandidateFromRow({ data: small(NEUT, `"x":1`),
      machine_kind: "script", creator_id: "victim", owner_user_id: "victim" });
    assert.equal(privateDtuHiddenFrom(colMach, null), true);
    const colLegit = dtuCandidateFromRow({ data: small(NEUT, `"x":1`),
      source: "feed", machine_kind: "solver",
      creator_id: "victim", owner_user_id: "victim" });
    assert.equal(privateDtuHiddenFrom(colLegit, null), false);
    // Nested unknown values restrict the same way.
    assert.equal(hidden(small(NEUT, `"source":{"type":"banana"}`)), true);
    assert.equal(hidden(small(NEUT, `"machine":{"kind":"script"}`)), true);
    assert.equal(hidden(big(NEUT, `"source":{"a":{"type":"banana"}}`)), true);
  });
});
