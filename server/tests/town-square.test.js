// Town Square (wild sweep F5): the town newspaper of what Concord's
// citizens really made, citizen pages, petition + vote for realm
// councils. One privacy projection is the only read path: allowlisted
// jobs and actors, allowlisted fields, outputs re-verified public at
// read time, people never named. Vote identity is server-forced; one
// vote per person; petition double-press is one petition.
//
// Run: node --test tests/town-square.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  townWeek, townCitizens, townCitizen, townCouncil, townMyPetitions,
  townPetitionDetail, townPetition, townVote, ensureTownSchema, hasTownSchema,
} from "../lib/town-square.js";
import { castVote, openSession, closeSession, submitPetition, petitionRealm, openSessionsWithBusiness } from "../lib/council-engine.js";
import registerRealmCouncilMacros from "../domains/realm-council.js";
import { askFirst } from "../lib/ask-first.js";
import { classifyLensActionRisk, BRIDGE_RISK } from "../lib/mcp-hermes-identity.js";
import { up as up039 } from "../migrations/039_emergent_identity.js";
import { up as up158 } from "../migrations/158_kingdoms.js";
import { up as up183 } from "../migrations/183_council_sessions.js";
import { up as up472 } from "../migrations/472_media_index.js";
import { up as up541 } from "../migrations/541_conkay_nextgen_blockers.js";
import { up as up553 } from "../migrations/553_autonomy_runs.js";
import { up as up559 } from "../migrations/559_town_square.js";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const DAY = 86_400_000;
const SECRET = "SECRETplanted";

function setupDb(file) {
  const db = new Database(file || ":memory:");
  up039(db); up158(db); up183(db); up472(db); up541(db); up553(db);
  db.exec(`CREATE TABLE IF NOT EXISTS dtu_store (
    id TEXT PRIMARY KEY, title TEXT, tier TEXT DEFAULT 'regular',
    scope TEXT DEFAULT 'global', tags TEXT DEFAULT '[]', source TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL,
    owner_user_id TEXT, visibility TEXT, privacy TEXT)`);
  up559(db);
  return db;
}

const run = (db, { id, job, actor, status = "done", reason = null, output = null, detail = {}, at = NOW - DAY }) =>
  db.prepare("INSERT INTO autonomy_runs (id, job, actor_id, status, reason, output_id, detail_json, created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(id, job, actor, status, reason, output, JSON.stringify(detail), at);

const media = (db, { id, owner = "concord-resident", privacy = "public", type = "image", title = "TEST picture", duration = null }) =>
  db.prepare(`INSERT INTO media_index (id, owner_id, privacy, mime_type, media_type, title, duration, row_json, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id, owner, privacy, type === "audio" ? "audio/wav" : "image/png", type, title, duration, "{}", "2026-12-25", "2026-12-25");

const dtu = (db, { id, title = "TEST worked example", visibility = "public", scope = "global", summary = "TEST summary of the worked example.", authoredBy = "emergent:citizen-1", owner = null }) =>
  db.prepare(`INSERT INTO dtu_store (id, title, scope, created_at, updated_at, data, visibility, owner_user_id)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, title, scope, "2026-12-25", "2026-12-25",
      JSON.stringify({ human: { summary }, meta: { authoredBy } }), visibility, owner);

const citizen = (db, id = "citizen-1", name = "Wren") =>
  db.prepare("INSERT INTO emergent_identity (emergent_id, given_name, current_focus, naming_metadata, last_active_at) VALUES (?,?,?,?,?)")
    .run(id, name, `${SECRET} focus`, `${SECRET} metadata`, NOW);

const realm = (db, id = "realm-1", name = "TEST Realm") =>
  db.prepare("INSERT INTO realms (id, name, world_id) VALUES (?,?,?)").run(id, name, "world-1");

function seedWeek(db) {
  citizen(db); realm(db);
  media(db, { id: "media-art-1", title: "TEST harbour at dawn" });
  run(db, { id: "r-art", job: "art", actor: "concord-resident", output: "media-art-1",
    detail: { title: "TEST harbour at dawn", prompt: `${SECRET} prompt`, sourceId: "dtu-source-1", look: [1, 2], mediaId: "media-art-1", fileHash: SECRET, url: "/api/media/media-art-1/stream" } });
  dtu(db, { id: "dtu-source-1", title: "TEST public source" });
  media(db, { id: "media-song-1", type: "audio", title: "TEST harbour song", duration: 95 });
  run(db, { id: "r-music", job: "music", actor: "concord-resident", output: "media-song-1", at: NOW - 2 * DAY,
    detail: { title: "TEST harbour song", idea: `${SECRET} idea`, genre: "lofi", key: "C", projectId: SECRET, mediaId: "media-song-1", fileHash: SECRET, url: "/api/media/media-song-1/stream" } });
  dtu(db, { id: "dtu-worked-1", title: "TEST worked example: load flow" });
  run(db, { id: "r-use", job: "use_lens", actor: "citizen-1", output: "dtu-worked-1", at: NOW - 3 * DAY,
    detail: { use: "physics-load", inputs: { secret: SECRET }, given: `${SECRET} given` } });
  // Tested idea: supported claim with a public published note.
  dtu(db, { id: "dtu_theory1", title: "TEST published note", authoredBy: "concord-solver-research" });
  db.prepare(`INSERT INTO conkay_research_claims (id, user_id, subject, property, value, unit, evidence_sha, status, detail_json, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run("claim-1", "concord-solver-research", `${SECRET} subject`, "losses", 39.87, "MW",
    "a".repeat(64), "supported",
    JSON.stringify({ hypothesis: { experiment: "grid-losses", inputs: { load: 1.6 }, comparedTo: { load: 0.8 }, prediction: { output: "losses", is: "above", value: 3 } },
      measured: 7.36969, dtuId: "dtu_theory1", model: SECRET, seed: SECRET }),
    new Date(NOW - 4 * DAY).toISOString());
  return db;
}

const deepScan = (payload, label) => {
  const text = JSON.stringify(payload);
  assert.ok(!text.includes(SECRET), `${label} leaked a planted secret: ${text.slice(0, 400)}`);
  assert.ok(!/provider|modelUsed|fileHash|diskPath|projectId|detail_json|prompt/i.test(text), `${label} leaked a forbidden field name`);
};

describe("town square — weekly page and privacy projection", () => {
  it("week shows art, music, worked example and tested idea, allowlisted only", () => {
    const db = seedWeek(setupDb());
    const r = townWeek(db, { userId: "person-1", now: NOW });
    assert.equal(r.ok, true);
    assert.equal(r.quiet, false);
    assert.equal(r.window.end, NOW);
    assert.equal(r.window.start, NOW - 7 * DAY);
    const kinds = r.stories.map((s) => s.kind).sort();
    assert.deepEqual(kinds, ["music", "picture", "tested-idea", "worked-example"]);
    assert.equal(r.total, 4);
    const art = r.stories.find((s) => s.kind === "picture");
    assert.equal(art.title, "TEST harbour at dawn");
    assert.equal(art.byline, "Made by Concord, by itself");
    assert.equal(art.url, "/api/media/media-art-1/stream");
    assert.equal(art.sourceTitle, "TEST public source");
    const song = r.stories.find((s) => s.kind === "music");
    assert.equal(song.genre, "lofi");
    assert.equal(song.durationSeconds, 95);
    const worked = r.stories.find((s) => s.kind === "worked-example");
    assert.equal(worked.byline, "Wren, a Concord citizen");
    assert.equal(worked.citizenId, "citizen-1");
    assert.equal(worked.dtuId, "dtu-worked-1");
    const tested = r.stories.find((s) => s.kind === "tested-idea");
    assert.equal(tested.verdict, "Supported");
    assert.equal(tested.dtuId, "dtu_theory1");
    deepScan(r, "week");
  });

  it("person-actor and spoofed-job runs never appear; private/deleted outputs drop", () => {
    const db = seedWeek(setupDb());
    // A person's overnight run, and a person spoofing an allowlisted job.
    run(db, { id: "r-person", job: "overnight", actor: "person-9", output: "media-art-1", detail: { title: `${SECRET} person` } });
    run(db, { id: "r-spoof", job: "art", actor: "person-9", output: "media-art-1", detail: { title: `${SECRET} spoof` } });
    run(db, { id: "r-spoof2", job: "use_lens", actor: "person-9", output: "dtu-worked-1", detail: { use: "x" } });
    run(db, { id: "r-unknown-job", job: "whatever", actor: "concord-resident", output: "media-art-1", detail: {} });
    // Output made private after the run, and output deleted after the run.
    media(db, { id: "media-private", privacy: "private", title: `${SECRET} private picture` });
    run(db, { id: "r-private", job: "art", actor: "concord-resident", output: "media-private", detail: { title: `${SECRET} private picture` } });
    run(db, { id: "r-deleted", job: "art", actor: "concord-resident", output: "media-gone", detail: { title: `${SECRET} deleted` } });
    dtu(db, { id: "dtu-private", visibility: "private", title: `${SECRET} private dtu` });
    run(db, { id: "r-dtu-private", job: "use_lens", actor: "citizen-1", output: "dtu-private", detail: { use: "x" } });
    // Source made private: story stands, source name drops.
    db.prepare("UPDATE dtu_store SET visibility = 'private' WHERE id = 'dtu-source-1'").run();
    const r = townWeek(db, { userId: "person-1", now: NOW });
    assert.equal(r.total, 4, "only the four verified stories");
    assert.equal(r.unavailable, 3, "private + deleted + private-dtu counted, not shown");
    assert.equal(r.stories.find((s) => s.kind === "picture").sourceTitle, null);
    deepScan(r, "week with plants");
    assert.ok(!JSON.stringify(r).includes("person-9"), "person actor id never appears");
  });

  it("quiet week, tried-nothing-kept and never-tried are three distinct states", () => {
    const empty = townWeek(setupDb(), { userId: "p1", now: NOW });
    assert.equal(empty.quiet, true);
    assert.equal(empty.tries.total, 0);
    assert.match(empty.quietLine, /quiet week/i);
    assert.match(empty.triesLine, /nothing was tried/i);

    const db = setupDb(); citizen(db);
    run(db, { id: "t1", job: "art", actor: "concord-resident", status: "not_kept", reason: "idea_not_new", detail: { prompt: SECRET } });
    run(db, { id: "t2", job: "music", actor: "concord-resident", status: "nothing_done", reason: "nothing_to_start_from" });
    run(db, { id: "t3", job: "use_lens", actor: "citizen-1", status: "failed", reason: `${SECRET} boom` });
    run(db, { id: "t4", job: "overnight", actor: "person-9", status: "done", output: "x" });
    const r = townWeek(db, { userId: "p1", now: NOW });
    assert.equal(r.quiet, true);
    assert.equal(r.tries.total, 3, "person job not counted");
    assert.equal(r.tries.kept, 0);
    assert.match(r.triesLine, /tried 3 times/i);
    assert.match(r.triesLine, /nothing was kept/i);
    deepScan(r, "tried week");
  });

  it("window boundary is exact and truncation counts reconcile", () => {
    const db = setupDb(); citizen(db);
    for (let i = 0; i < 25; i++) {
      media(db, { id: `media-${i}`, title: `TEST picture ${i}` });
      run(db, { id: `r-${i}`, job: "art", actor: "concord-resident", output: `media-${i}`, at: NOW - i * 1000, detail: { title: `TEST picture ${i}` } });
    }
    media(db, { id: "media-old", title: "TEST too old" });
    run(db, { id: "r-old", job: "art", actor: "concord-resident", output: "media-old", at: NOW - 7 * DAY - 1, detail: {} });
    media(db, { id: "media-edge", title: "TEST on the edge" });
    run(db, { id: "r-edge", job: "art", actor: "concord-resident", output: "media-edge", at: NOW - 7 * DAY, detail: {} });
    const page1 = townWeek(db, { userId: "p1", now: NOW, limit: 20, offset: 0 });
    assert.equal(page1.total, 26);
    assert.equal(page1.stories.length, 20);
    assert.equal(page1.hasMore, true);
    const page2 = townWeek(db, { userId: "p1", now: NOW, limit: 20, offset: 20 });
    assert.equal(page2.stories.length, 6);
    assert.equal(page2.hasMore, false);
    const ids = new Set([...page1.stories, ...page2.stories].map((s) => s.id));
    assert.equal(ids.size, 26, "pages do not overlap");
  });

  it("council decisions in the week are projected, people never named", () => {
    const db = seedWeek(setupDb());
    const s = openSession(db, "realm-1", 1, 1);
    const p1 = submitPetition(db, s.sessionId, { kind: "player", id: "person-9" }, "TEST mend the bridge", `${SECRET} body is the petitioner's own words`);
    const p2 = submitPetition(db, s.sessionId, { kind: "npc", id: "citizen-1" }, "TEST light the square", null);
    castVote(db, p1.petitionId, "person-1", "aye");
    castVote(db, p2.petitionId, "person-2", "nay");
    closeSession(db, s.sessionId);
    db.prepare("UPDATE council_sessions SET closed_at = ? WHERE id = ?").run(Math.floor((NOW - DAY) / 1000), s.sessionId);
    const r = townWeek(db, { userId: "person-1", now: NOW });
    assert.equal(r.decisionsTotal, 2);
    const mine = r.decisions.find((d) => d.topic.includes("bridge"));
    assert.equal(mine.resolution, "approved");
    assert.equal(mine.petitioner, "a Concord member");
    assert.deepEqual(mine.tally, { aye: 1, nay: 0, abstain: 0 });
    const npc = r.decisions.find((d) => d.topic.includes("light"));
    assert.equal(npc.petitioner, "Wren, a Concord citizen");
    assert.ok(!JSON.stringify(r.decisions).includes("person-9"));
    assert.ok(!JSON.stringify(r.decisions).includes("person-2"), "voter identities never listed");
  });
});

describe("town square — citizens", () => {
  it("rail lists resident as Concord itself and citizens labelled, counts basis named", () => {
    const db = seedWeek(setupDb());
    citizen(db, "citizen-2", "Alder");
    const r = townCitizens(db, { userId: "p1", now: NOW });
    assert.equal(r.ok, true);
    const resident = r.citizens.find((c) => c.id === "concord-resident");
    assert.equal(resident.name, "Concord itself");
    assert.equal(resident.label, "Concord, by itself");
    assert.equal(resident.madeCount, 2);
    const wren = r.citizens.find((c) => c.id === "citizen-1");
    assert.equal(wren.label, "Concord citizen");
    assert.equal(wren.madeCount, 1);
    assert.equal(r.total, 3);
    deepScan(r, "citizens");
  });

  it("citizen page is newest-first, paginated exact, person id is not_found", () => {
    const db = seedWeek(setupDb());
    const s = openSession(db, "realm-1", 1, 1);
    submitPetition(db, s.sessionId, { kind: "npc", id: "citizen-1" }, "TEST light the square", null);
    const r = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 1, offset: 0 });
    assert.equal(r.ok, true);
    assert.equal(r.citizen.name, "Wren");
    assert.equal(r.citizen.label, "Concord citizen");
    assert.equal(r.total, 2, "worked example + petition");
    assert.equal(r.activity.length, 1);
    assert.equal(r.hasMore, true);
    const page2 = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 1, offset: 1 });
    assert.equal(page2.activity.length, 1);
    assert.notEqual(r.activity[0].id, page2.activity[0].id);
    assert.equal(townCitizen(db, { userId: "p1", id: "person-9", now: NOW }).error, "not_found");
    assert.equal(townCitizen(db, { userId: "p1", id: "nobody", now: NOW }).error, "not_found");
    deepScan(r, "citizen page");
    const resident = townCitizen(db, { userId: "p1", id: "concord-resident", now: NOW });
    assert.equal(resident.citizen.name, "Concord itself");
    assert.equal(resident.total, 2);
  });
});

describe("town square — petition and vote integrity", () => {
  it("petition waits truthfully, double press is one, mismatch key refused, rate capped", () => {
    const db = setupDb(); realm(db);
    const args = { userId: "person-1", realmId: "realm-1", topic: "TEST mend the bridge", body: "Please.", idempotencyKey: "key-0001", seasonId: 1, year: 1, now: NOW };
    const first = townPetition(db, args);
    assert.equal(first.ok, true);
    assert.equal(first.waiting, true, "no session open yet");
    const again = townPetition(db, args);
    assert.equal(again.ok, true);
    assert.equal(again.petition.id, first.petition.id);
    assert.equal(again.alreadyFiled, true);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM council_petitions").get().n, 1);
    const mismatch = townPetition(db, { ...args, topic: "TEST a different ask" });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.error, "idempotency_key_reused");
    // Open the session: a new petition joins it, waiting=false.
    openSession(db, "realm-1", 1, 1);
    const joined = townPetition(db, { ...args, topic: "TEST light the square", idempotencyKey: "key-0002" });
    assert.equal(joined.waiting, false);
    // Length caps plain.
    assert.equal(townPetition(db, { ...args, topic: "x".repeat(121), idempotencyKey: "key-0003" }).error, "topic_too_long");
    assert.equal(townPetition(db, { ...args, topic: "TEST ok topic", body: "x".repeat(2001), idempotencyKey: "key-0004" }).error, "body_too_long");
    assert.equal(townPetition(db, { ...args, realmId: "nope", idempotencyKey: "key-0005" }).error, "realm_not_found");
    // Rate: 5 a day. Two filed; three more pass, the sixth is refused.
    for (let i = 3; i <= 5; i++) {
      assert.equal(townPetition(db, { ...args, topic: `TEST ask ${i}`, idempotencyKey: `key-100${i}` }).ok, true);
    }
    assert.equal(townPetition(db, { ...args, topic: "TEST one too many", idempotencyKey: "key-1006" }).error, "petition_rate_limited");
  });

  it("one vote per person, identity forced, change is one row, closed/resolved/nonexistent refused", () => {
    const db = setupDb(); realm(db); citizen(db);
    const s = openSession(db, "realm-1", 1, 1);
    const p = submitPetition(db, s.sessionId, { kind: "npc", id: "citizen-1" }, "TEST light the square", null);
    // Spoofed memberId refused, never recorded.
    const spoof = townVote(db, { userId: "person-1", petitionId: p.petitionId, vote: "aye", memberId: "person-2" });
    assert.equal(spoof.ok, false);
    assert.equal(spoof.error, "member_mismatch");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM council_votes").get().n, 0);
    const v1 = townVote(db, { userId: "person-1", petitionId: p.petitionId, vote: "aye" });
    assert.equal(v1.ok, true);
    assert.deepEqual(v1.tally, { aye: 1, nay: 0, abstain: 0 });
    const v2 = townVote(db, { userId: "person-1", petitionId: p.petitionId, vote: "nay" });
    assert.deepEqual(v2.tally, { aye: 0, nay: 1, abstain: 0 }, "change replaces, still one vote");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM council_votes").get().n, 1);
    townVote(db, { userId: "person-2", petitionId: p.petitionId, vote: "aye" });
    const detail = townPetitionDetail(db, { userId: "person-1", id: p.petitionId });
    assert.equal(detail.petition.ownVote, "nay");
    assert.deepEqual(detail.petition.tally, { aye: 1, nay: 1, abstain: 0 });
    assert.ok(!JSON.stringify(detail).includes("person-2"));
    // Engine-level refusals.
    assert.equal(castVote(db, "cp_missing", "person-1", "aye").reason, "petition_not_found");
    closeSession(db, s.sessionId);
    assert.equal(townVote(db, { userId: "person-3", petitionId: p.petitionId, vote: "aye" }).error, "already_resolved");
    const s2 = openSession(db, "realm-1", 2, 1);
    const p2 = submitPetition(db, s2.sessionId, { kind: "player", id: "person-9" }, "TEST second ask", null);
    db.prepare("UPDATE council_sessions SET status = 'closed' WHERE id = ?").run(s2.sessionId);
    assert.equal(townVote(db, { userId: "person-3", petitionId: p2.petitionId, vote: "aye" }).error, "session_not_open");
    assert.equal(townVote(db, { userId: "person-3", petitionId: p2.petitionId, vote: "maybe" }).error, "bad_vote");
  });

  it("council payload: realms, open petitions projected, my petitions with decision", () => {
    const db = setupDb(); realm(db); citizen(db);
    const mine = townPetition(db, { userId: "person-1", realmId: "realm-1", topic: "TEST my ask", body: null, idempotencyKey: "key-mine", seasonId: 1, year: 1, now: NOW });
    assert.equal(mine.waiting, true);
    openSession(db, "realm-1", 1, 1);
    const theirs = submitPetition(db, mine.petition.sessionId, { kind: "player", id: "person-9" }, "TEST their ask", null);
    const council = townCouncil(db, { userId: "person-1", now: NOW });
    assert.deepEqual(council.realms, [{ id: "realm-1", name: "TEST Realm", sitting: true }]);
    assert.equal(council.realmsTotal, 1);
    assert.equal(council.openTotal, 2);
    const theirRow = council.open.find((x) => x.id === theirs.petitionId);
    assert.equal(theirRow.petitioner, "a Concord member");
    assert.ok(!JSON.stringify(council).includes("person-9"));
    townVote(db, { userId: "person-2", petitionId: mine.petition.id, vote: "aye" });
    closeSession(db, mine.petition.sessionId);
    const my = townMyPetitions(db, { userId: "person-1", now: NOW });
    assert.equal(my.total, 1);
    assert.equal(my.petitions[0].resolution, "approved");
    assert.equal(my.petitions[0].petitioner, "you");
    assert.equal(townMyPetitions(db, { userId: "person-9", now: NOW }).total, 1);
  });

  it("ask-first: petition and vote are high for Kay, reads are not; legacy macros too", () => {
    assert.ok(askFirst("town_square", "petition"));
    assert.ok(askFirst("town_square", "vote"));
    assert.ok(askFirst("realm_council", "cast_vote"));
    assert.ok(askFirst("realm_council", "submit_petition"));
    assert.equal(classifyLensActionRisk("town_square", "petition"), BRIDGE_RISK.HIGH);
    assert.equal(classifyLensActionRisk("town_square", "vote"), BRIDGE_RISK.HIGH);
    assert.equal(askFirst("town_square", "week"), null);
    assert.equal(askFirst("town_square", "citizen"), null);
  });
});

describe("town square — migration 559 shape repair", () => {
  it("partial shapes and duplicate idempotency rows repair, ensure idempotent", () => {
    const db = new Database(":memory:");
    up183(db);
    // Pre-existing partial: column present, wrong-shape index squatting,
    // duplicate keys from before the unique index.
    db.exec("ALTER TABLE council_petitions ADD COLUMN idempotency_key TEXT");
    db.exec("CREATE INDEX idx_town_petition_key ON council_petitions (topic)");
    const ins = db.prepare("INSERT INTO council_petitions (id, session_id, petitioner_kind, petitioner_id, topic, idempotency_key) VALUES (?,?,?,?,?,?)");
    ins.run("cp_a", "s1", "player", "person-1", "TEST one", "dup-key");
    ins.run("cp_b", "s1", "player", "person-1", "TEST two", "dup-key");
    assert.equal(hasTownSchema(db), false);
    ensureTownSchema(db);
    assert.equal(hasTownSchema(db), true);
    ensureTownSchema(db);
    assert.equal(hasTownSchema(db), true);
    const rows = db.prepare("SELECT id, idempotency_key FROM council_petitions ORDER BY id").all();
    assert.equal(rows.length, 2, "no petition deleted to make the index fit");
    assert.equal(rows[0].idempotency_key, "dup-key", "earliest keeps the key");
    assert.equal(rows[1].idempotency_key, null, "later duplicate key cleared, row kept");
  });

  it("cross-process double petition press and vote race stay exact", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "town-xproc-"));
    const file = path.join(dir, "town.db");
    const db = setupDb(file); realm(db);
    const s = openSession(db, "realm-1", 1, 1);
    const p = submitPetition(db, s.sessionId, { kind: "player", id: "person-9" }, "TEST race ask", null);
    db.close();
    const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "town-square.js");
    const child = (code) => spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 60_000 });
    const petitionCode = `
      import Database from "better-sqlite3";
      import { townPetition } from ${JSON.stringify(lib)};
      const db = new Database(${JSON.stringify(file)});
      const r = townPetition(db, { userId: "person-1", realmId: "realm-1", topic: "TEST race petition", body: null, idempotencyKey: "race-key", seasonId: 1, year: 1, now: ${NOW} });
      console.log(JSON.stringify(r.ok ? { ok: true, id: r.petition.id } : r));
    `;
    const results = [child(petitionCode), child(petitionCode), child(petitionCode)];
    for (const r of results) assert.equal(r.status, 0, r.stderr);
    const ids = results.map((r) => JSON.parse(r.stdout.trim()).id);
    assert.equal(new Set(ids).size, 1, "three processes, one petition");
    const voteCode = (user) => `
      import Database from "better-sqlite3";
      import { townVote } from ${JSON.stringify(lib)};
      const db = new Database(${JSON.stringify(file)});
      const r = townVote(db, { userId: ${JSON.stringify(user)}, petitionId: ${JSON.stringify(p.petitionId)}, vote: "aye" });
      console.log(JSON.stringify(r));
    `;
    const votes = [child(voteCode("person-1")), child(voteCode("person-2")), child(voteCode("person-1"))];
    for (const r of votes) assert.equal(r.status, 0, r.stderr);
    const check = new Database(file, { readonly: true });
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM council_petitions WHERE topic = 'TEST race petition'").get().n, 1);
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM council_votes WHERE petition_id = ?").get(p.petitionId).n, 2);
    check.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("town square — pass 2 audit defects", () => {
  it("worked example authorship verified; tries statuses allowlisted", () => {
    const db = setupDb(); citizen(db); citizen(db, "citizen-2", "Alder");
    dtu(db, { id: "dtu-person", title: `${SECRET} person title`, summary: `${SECRET} person summary`, authoredBy: "person-9", owner: "person-9" });
    run(db, { id: "r-person-dtu", job: "use_lens", actor: "citizen-1", output: "dtu-person", detail: {} });
    dtu(db, { id: "dtu-other", title: "TEST other citizen example", authoredBy: "emergent:citizen-2" });
    run(db, { id: "r-other-dtu", job: "use_lens", actor: "citizen-1", output: "dtu-other", detail: {} });
    run(db, { id: "r-secret-status", job: "art", actor: "concord-resident", status: `${SECRET}status`, reason: "idea_not_new", detail: {} });
    const r = townWeek(db, { userId: "person-1", now: NOW });
    assert.equal(r.total, 0, "person/other-citizen DTUs are not Wren's story");
    assert.equal(r.unavailable, 2);
    assert.equal(r.tries.byStatus.unknown, 1);
    assert.ok(!JSON.stringify(r).includes(SECRET));
    assert.ok(!JSON.stringify(r).includes("person-9"));
  });

  it("unavailable-only and candidate-cap weeks are not quiet", () => {
    const db = setupDb(); citizen(db);
    media(db, { id: "media-gone-private", privacy: "private", title: "TEST made then private" });
    run(db, { id: "r-unavail", job: "art", actor: "concord-resident", output: "media-gone-private", detail: {} });
    const r = townWeek(db, { userId: "p1", now: NOW });
    assert.equal(r.total, 0);
    assert.equal(r.unavailable, 1);
    assert.equal(r.quiet, false, "something was made, it is just no longer available");
    assert.equal(r.quietLine, null);
    assert.match(r.weekLine, /no longer available/i);
    const resident = townCitizen(db, { userId: "p1", id: "concord-resident", now: NOW });
    assert.equal(resident.total, 0);
    assert.equal(resident.unavailable, 1);

    const capped = setupDb(); citizen(capped);
    for (let i = 0; i < 501; i++) {
      run(capped, { id: `cap-${i}`, job: "art", actor: "concord-resident", output: `missing-${i}`, at: NOW - i * 1000, detail: {} });
    }
    const cr = townWeek(capped, { userId: "p1", now: NOW });
    assert.equal(cr.totalIsLowerBound, true);
    assert.equal(cr.quiet, false, "truncated candidate list cannot claim nothing was made");
    assert.equal(cr.quietLine, null);
  });

  it("citizen truncation flags, page past cap, madeCount only showable pairs, evidence link", () => {
    const db = setupDb(); citizen(db); realm(db);
    const s = openSession(db, "realm-1", 1, 1);
    const ins = db.prepare("INSERT INTO council_petitions (id, session_id, petitioner_kind, petitioner_id, topic, submitted_at) VALUES (?,?,?,?,?,?)");
    for (let i = 0; i < 501; i++) ins.run(`cp_cap_${i}`, s.sessionId, "npc", "citizen-1", `TEST petition ${i}`, Math.floor(NOW / 1000) - i);
    const page = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 20, offset: 500 });
    assert.equal(page.total, 501, "501 petitions counted exact, not capped at 500");
    assert.equal(page.totalIsLowerBound, false);
    assert.equal(page.activity.length, 1, "the 501st petition is reachable");
    // madeCount: citizen art and resident use_lens are not page-showable pairs.
    media(db, { id: "media-citizen-art", title: "TEST citizen art run" });
    run(db, { id: "r-citizen-art", job: "art", actor: "citizen-1", output: "media-citizen-art", detail: {} });
    dtu(db, { id: "dtu-resident-use", authoredBy: "emergent:citizen-1" });
    run(db, { id: "r-resident-use", job: "use_lens", actor: "concord-resident", output: "dtu-resident-use", detail: {} });
    const rail = townCitizens(db, { userId: "p1", now: NOW });
    assert.equal(rail.citizens.find((c) => c.id === "citizen-1").madeCount, 0);
    assert.equal(rail.citizens.find((c) => c.id === "concord-resident").madeCount, 0);
    // Evidence-only tested idea links to the notebook.
    db.prepare(`INSERT INTO conkay_research_claims (id, user_id, subject, property, value, unit, evidence_sha, status, detail_json, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run("claim-evidence", "concord-solver-research", "TEST subject", "losses", 1, "MW",
      "b".repeat(64), "supported",
      JSON.stringify({ hypothesis: { experiment: "grid-losses", inputs: { load: 1.6 }, comparedTo: { load: 0.8 }, prediction: { output: "losses", is: "above", value: 3 } }, measured: 2 }),
      new Date(NOW - DAY).toISOString());
    const week = townWeek(db, { userId: "p1", now: NOW });
    const tested = week.stories.find((x) => x.kind === "tested-idea");
    assert.ok(tested, "evidence-only claim is a story");
    assert.equal(tested.evidenceUrl, "/lenses/research?tab=notebook");
  });

  it("legacy submit_petition shares auth, caps, rate and idempotency", async () => {
    const db = setupDb(); realm(db);
    const macros = new Map();
    registerRealmCouncilMacros((_d, name, fn) => macros.set(name, fn));
    const as = (userId, input) => macros.get("submit_petition")({ db, actor: { userId } }, input);
    assert.equal((await as("anon", { realmId: "realm-1", topic: "TEST anon ask" })).ok, false);
    assert.equal((await as("guest", { realmId: "realm-1", topic: "TEST guest ask" })).ok, false);
    assert.equal((await as("person-1", { realmId: "realm-1", topic: "x".repeat(121) })).reason, "topic_too_long");
    const first = await as("person-1", { realmId: "realm-1", topic: "TEST legacy ask", idempotencyKey: "legacy-key-1" });
    assert.equal(first.ok, true, JSON.stringify(first));
    const again = await as("person-1", { realmId: "realm-1", topic: "TEST legacy ask", idempotencyKey: "legacy-key-1" });
    assert.equal(again.petitionId, first.petitionId, "same key same petition");
    for (let i = 2; i <= 5; i++) {
      assert.equal((await as("person-1", { realmId: "realm-1", topic: `TEST legacy ask ${i}`, idempotencyKey: `legacy-key-${i}` })).ok, true);
    }
    const sixth = await as("person-1", { realmId: "realm-1", topic: "TEST legacy ask 6", idempotencyKey: "legacy-key-6" });
    assert.equal(sixth.ok, false, "rate cap applies on the legacy macro too");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM council_petitions WHERE petitioner_id = 'person-1'").get().n, 5);
  });

  it("rate cap holds cross-process; idempotency key scoped by petitioner kind", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "town-rate-"));
    const file = path.join(dir, "town.db");
    const db = setupDb(file); realm(db);
    const s = openSession(db, "realm-1", 1, 1);
    const ins = db.prepare("INSERT INTO council_petitions (id, session_id, petitioner_kind, petitioner_id, topic, submitted_at, idempotency_key) VALUES (?,?,?,?,?,?,?)");
    for (let i = 0; i < 4; i++) ins.run(`cp_seed_${i}`, s.sessionId, "player", "person-1", `TEST seed ${i}`, Math.floor(NOW / 1000), `seed-key-${i}`);
    ins.run("cp_npc_key", s.sessionId, "npc", "person-2", "TEST npc same id", Math.floor(NOW / 1000), "shared-key");
    db.close();
    const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "town-square.js");
    const child = (key) => new Promise((resolve, reject) => {
      const code = `
        import Database from "better-sqlite3";
        import { townPetition } from ${JSON.stringify(lib)};
        const db = new Database(${JSON.stringify(file)});
        const r = townPetition(db, { userId: "person-1", realmId: "realm-1", topic: "TEST race ask ${key}", body: null, idempotencyKey: ${JSON.stringify(key)}, seasonId: 1, year: 1, now: ${NOW} });
        console.log(JSON.stringify({ ok: r.ok, error: r.error || null }));
      `;
      const p = spawn(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
      let out = "", err = "";
      p.stdout.on("data", (d) => { out += d; });
      p.stderr.on("data", (d) => { err += d; });
      p.on("error", reject);
      p.on("close", (status) => (status === 0 ? resolve(JSON.parse(out.trim())) : reject(new Error(err))));
    });
    const results = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => child(`race-key-${i}`)));
    assert.equal(results.filter((r) => r.ok).length, 1, `cap 5 with 4 filed: exactly one of six presses lands (${JSON.stringify(results)})`);
    const check = new Database(file);
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM council_petitions WHERE petitioner_kind = 'player' AND petitioner_id = 'person-1'").get().n, 5);
    // NPC row with same id+key does not block the person's own key.
    const own = townPetition(check, { userId: "person-2", realmId: "realm-1", topic: "TEST other person", body: null, idempotencyKey: "shared-key", seasonId: 1, year: 1, now: NOW });
    assert.equal(own.ok, true, JSON.stringify(own));
    check.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("petition after close keeps the decision; close/open guards truthful", () => {
    const db = setupDb(); realm(db); citizen(db);
    const s = openSession(db, "realm-1", 1, 1);
    const p = submitPetition(db, s.sessionId, { kind: "player", id: "person-9" }, "TEST decided ask", null);
    castVote(db, p.petitionId, "person-1", "aye");
    assert.equal(closeSession(db, s.sessionId).ok, true);
    db.prepare("UPDATE council_sessions SET closed_at = ? WHERE id = ?").run(Math.floor((NOW - DAY) / 1000), s.sessionId);
    assert.equal(townWeek(db, { userId: "person-1", now: NOW }).decisionsTotal, 1);
    const filed = townPetition(db, { userId: "person-1", realmId: "realm-1", topic: "TEST after close ask", body: null, idempotencyKey: "after-close-1", seasonId: 1, year: 1, now: NOW });
    assert.equal(filed.ok, true, JSON.stringify(filed));
    assert.equal(filed.waiting, true, "waits for the next sitting, does not reopen history");
    const closedRow = db.prepare("SELECT status, closed_at FROM council_sessions WHERE id = ?").get(s.sessionId);
    assert.equal(closedRow.status, "closed");
    assert.equal(closedRow.closed_at, Math.floor((NOW - DAY) / 1000), "closed_at written once");
    assert.equal(townWeek(db, { userId: "person-1", now: NOW }).decisionsTotal, 1, "decision stays in the paper");
    // Guards: nonexistent, scheduled, reclose, reopen.
    assert.equal(closeSession(db, "cs_missing").ok, false);
    const sched = db.prepare("SELECT id, status FROM council_sessions WHERE id = ?").get(filed.petition.sessionId);
    assert.equal(sched.status, "scheduled");
    assert.equal(closeSession(db, sched.id).ok, false, "a waiting session never sat; closing it decides nothing");
    assert.equal(db.prepare("SELECT resolution FROM council_petitions WHERE id = ?").get(filed.petition.id).resolution, null);
    assert.equal(closeSession(db, s.sessionId).ok, false, "reclose refused");
    assert.equal(db.prepare("SELECT closed_at FROM council_sessions WHERE id = ?").get(s.sessionId).closed_at, Math.floor((NOW - DAY) / 1000));
    assert.equal(openSession(db, "realm-1", 1, 1).ok, false, "reopening a closed session refused");
    assert.equal(db.prepare("SELECT status FROM council_sessions WHERE id = ?").get(s.sessionId).status, "closed");
  });
});

describe("town square — pass 3 audit defects", () => {
  it("archived session is history: no resurrect, petition waits, cycle skips", () => {
    const db = setupDb(); realm(db); citizen(db);
    const s = openSession(db, "realm-1", 1, 1);
    const p = submitPetition(db, s.sessionId, { kind: "player", id: "person-9" }, "TEST decided ask", null);
    castVote(db, p.petitionId, "person-1", "aye");
    assert.equal(closeSession(db, s.sessionId).ok, true);
    const closedAt = Math.floor((NOW - DAY) / 1000);
    db.prepare("UPDATE council_sessions SET closed_at = ?, status = 'archived' WHERE id = ?").run(closedAt, s.sessionId);
    assert.equal(townWeek(db, { userId: "person-1", now: NOW }).decisionsTotal, 1);
    // Open refuses; archived row untouched.
    assert.equal(openSession(db, "realm-1", 1, 1).ok, false, "archived session cannot be resurrected");
    let row = db.prepare("SELECT status, closed_at FROM council_sessions WHERE id = ?").get(s.sessionId);
    assert.equal(row.status, "archived");
    assert.equal(row.closed_at, closedAt);
    // Session-targeted filing refuses; realm filing waits on next season.
    const targeted = townPetition(db, { userId: "person-1", sessionId: s.sessionId, topic: "TEST into archive", body: null, idempotencyKey: "archived-target-1", now: NOW });
    assert.equal(targeted.ok, false);
    assert.equal(targeted.error, "session_not_open");
    assert.equal(submitPetition(db, s.sessionId, { kind: "player", id: "person-1" }, "TEST direct archive", null).ok, false);
    const filed = petitionRealm(db, "realm-1", { kind: "player", id: "person-1" }, "TEST after archive ask", null, 1, 1, { idempotencyKey: "archived-wait-1" });
    assert.equal(filed.ok, true, JSON.stringify(filed));
    assert.equal(filed.waiting, true, "waits for the next sitting, not filed into the archive");
    assert.notEqual(filed.sessionId, s.sessionId);
    const waiting = db.prepare("SELECT season_id, status FROM council_sessions WHERE id = ?").get(filed.sessionId);
    assert.equal(waiting.season_id, 2);
    assert.equal(waiting.status, "scheduled");
    // Same-season cycle cannot resurrect or move business into the archive.
    openSessionsWithBusiness(db, 1, 1);
    row = db.prepare("SELECT status, closed_at FROM council_sessions WHERE id = ?").get(s.sessionId);
    assert.equal(row.status, "archived", "cycle does not resurrect archived history");
    assert.equal(row.closed_at, closedAt);
    assert.equal(db.prepare("SELECT session_id FROM council_petitions WHERE id = ?").get(filed.petitionId).session_id, filed.sessionId);
    assert.equal(townWeek(db, { userId: "person-1", now: NOW }).decisionsTotal, 1, "decision stays in the paper");
    // Next-season cycle opens the waiting sitting; its vote lands.
    openSessionsWithBusiness(db, 2, 1);
    assert.equal(db.prepare("SELECT status FROM council_sessions WHERE id = ?").get(filed.sessionId).status, "open");
    assert.equal(castVote(db, filed.petitionId, "person-2", "aye").ok, true);
  });

  it("citizen activity past 1000 reachable, total stable", () => {
    const db = setupDb(); citizen(db); realm(db);
    const s = openSession(db, "realm-1", 1, 1);
    const ins = db.prepare("INSERT INTO council_petitions (id, session_id, petitioner_kind, petitioner_id, topic, submitted_at) VALUES (?,?,?,?,?,?)");
    for (let i = 0; i < 1501; i++) ins.run(`cp_deep_${i}`, s.sessionId, "npc", "citizen-1", `TEST deep petition ${i}`, Math.floor(NOW / 1000) - i);
    for (const [offset, len, hasMore] of [[0, 20, true], [950, 20, true], [1000, 20, true], [1450, 20, true], [1500, 1, false]]) {
      const page = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 20, offset });
      assert.equal(page.activity.length, len, `offset ${offset} reachable, no empty show-more page`);
      assert.equal(page.hasMore, hasMore, `offset ${offset} hasMore truthful`);
      assert.equal(page.total, 1501, `offset ${offset} total stable exact`);
      assert.equal(page.totalIsLowerBound, false);
    }
  });

  it("week unavailable count is a lower bound under truncation", () => {
    const db = setupDb(); citizen(db);
    for (let i = 0; i < 501; i++) {
      run(db, { id: `capu-${i}`, job: "art", actor: "concord-resident", output: `missing-u-${i}`, at: NOW - i * 1000, detail: {} });
    }
    const r = townWeek(db, { userId: "p1", now: NOW });
    assert.equal(r.unavailable, 500);
    assert.equal(r.unavailableIsLowerBound, true, "501st candidate unread: 500 is a lower bound");
    assert.match(r.weekLine, /^At least 500 things were made/);
    const exact = setupDb(); citizen(exact);
    run(exact, { id: "r-one-gone", job: "art", actor: "concord-resident", output: "missing-one", detail: {} });
    const er = townWeek(exact, { userId: "p1", now: NOW });
    assert.equal(er.unavailable, 1);
    assert.equal(er.unavailableIsLowerBound, false);
    assert.match(er.weekLine, /^1 thing was made/);
  });

  it("tested idea DTU authorship verified: person/other/owned notes not linked", () => {
    const db = setupDb(); citizen(db);
    const claim = (id, dtuId, evidence) => db.prepare(
      `INSERT INTO conkay_research_claims (id, user_id, subject, property, value, unit, evidence_sha, status, detail_json, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, "concord-solver-research", "TEST subject", "losses", 1, "MW",
      evidence, "supported",
      JSON.stringify({ hypothesis: { experiment: "grid-losses", inputs: { load: 1.6 }, comparedTo: { load: 0.8 }, prediction: { output: "losses", is: "above", value: 3 } }, measured: 2, dtuId }),
      new Date(NOW - DAY).toISOString());
    dtu(db, { id: "dtu_personnote", title: `${SECRET} person note`, authoredBy: "person-9", owner: "person-9" });
    claim("claim-person-note", "dtu_personnote", "c".repeat(64));
    dtu(db, { id: "dtu_othernote", title: "TEST other note", authoredBy: "emergent:citizen-1" });
    claim("claim-other-note", "dtu_othernote", "d".repeat(64));
    dtu(db, { id: "dtu_ownednote", title: "TEST owned note", authoredBy: "concord-solver-research", owner: "person-9" });
    claim("claim-owned-note", "dtu_ownednote", null);
    dtu(db, { id: "dtu_realnote", title: "TEST real note", authoredBy: "concord-solver-research" });
    claim("claim-real-note", "dtu_realnote", "e".repeat(64));
    const r = townWeek(db, { userId: "p1", now: NOW });
    const tested = r.stories.filter((x) => x.kind === "tested-idea");
    const byDtu = tested.map((x) => x.dtuId);
    assert.ok(!byDtu.includes("dtu_personnote"), "person-owned DTU not linked under Tested by Concord");
    assert.ok(!byDtu.includes("dtu_othernote"), "other-authored DTU not linked");
    assert.ok(!byDtu.includes("dtu_ownednote"), "researcher-authored but person-owned DTU not linked");
    assert.ok(byDtu.includes("dtu_realnote"), "real published note still linked");
    // Evidence-backed claims keep the evidence link without the DTU link;
    // the owned note with no evidence is unavailable, never a dead claim.
    assert.equal(tested.length, 3);
    assert.equal(r.unavailable, 1);
    for (const x of tested.filter((y) => !y.dtuId)) assert.equal(x.evidenceUrl, "/lenses/research?tab=notebook");
    assert.ok(!JSON.stringify(r).includes(SECRET));
    assert.ok(!JSON.stringify(r).includes("person-9"));
  });
});

describe("town square — pass 4 audit defects", () => {
  it("verified citizen stories reachable behind an unavailable head", () => {
    const db = setupDb(); citizen(db);
    // 600 newest runs whose outputs are gone, then 30 verified older.
    for (let i = 0; i < 600; i++) {
      run(db, { id: `r-gone-${i}`, job: "use_lens", actor: "citizen-1", output: `dtu-gone-${i}`, at: NOW - i * 1000, detail: {} });
    }
    for (let i = 0; i < 30; i++) {
      dtu(db, { id: `dtu-kept-${i}`, title: `TEST kept example ${i}` });
      run(db, { id: `r-kept-${i}`, job: "use_lens", actor: "citizen-1", output: `dtu-kept-${i}`, at: NOW - (600 + i) * 1000, detail: {} });
    }
    const first = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 20, offset: 0 });
    assert.equal(first.activity.length, 20, "first page fills with verified stories past the unavailable head");
    assert.ok(first.activity.every((a) => a.type === "made"));
    assert.equal(first.hasMore, true);
    assert.equal(first.unavailable, 600);
    assert.equal(first.totalIsLowerBound, true, "unscanned runs may hold more verified stories");
    assert.ok(first.total >= 21, `total is a truthful lower bound past the page, got ${first.total}`);
    const second = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 20, offset: 20 });
    assert.equal(second.activity.length, 10, "remaining verified stories reachable, no empty show-more page");
    assert.equal(second.total, 30, "exhausted scan: total exact");
    assert.equal(second.totalIsLowerBound, false);
    assert.equal(second.unavailable, 600);
    assert.equal(second.unavailableIsLowerBound, false);
    assert.equal(second.hasMore, false);
    const ids = new Set([...first.activity, ...second.activity].map((a) => a.id));
    assert.equal(ids.size, 30, "every verified story on exactly one page");
    const past = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 20, offset: 30 });
    assert.equal(past.activity.length, 0);
    assert.equal(past.total, 30);
    assert.equal(past.hasMore, false);
  });

  it("verified resident stories reachable behind an unavailable head", () => {
    const db = setupDb(); citizen(db);
    for (let i = 0; i < 600; i++) {
      run(db, { id: `r-art-gone-${i}`, job: "art", actor: "concord-resident", output: `media-gone-${i}`, at: NOW - i * 1000, detail: {} });
    }
    for (let i = 0; i < 30; i++) {
      media(db, { id: `media-kept-${i}`, title: `TEST kept picture ${i}` });
      run(db, { id: `r-art-kept-${i}`, job: "art", actor: "concord-resident", output: `media-kept-${i}`, at: NOW - (600 + i) * 1000, detail: {} });
    }
    const first = townCitizen(db, { userId: "p1", id: "concord-resident", now: NOW, limit: 20, offset: 0 });
    assert.equal(first.activity.length, 20, "resident first page fills past the unavailable head");
    assert.equal(first.hasMore, true);
    assert.equal(first.unavailable, 600);
    const second = townCitizen(db, { userId: "p1", id: "concord-resident", now: NOW, limit: 20, offset: 20 });
    assert.equal(second.activity.length, 10);
    assert.equal(second.total, 30);
    assert.equal(second.totalIsLowerBound, false);
    assert.equal(second.hasMore, false);
  });

  it("orphan vote is not counted in citizen total", () => {
    const db = setupDb(); citizen(db); realm(db);
    const s = openSession(db, "realm-1", 1, 1);
    const p = submitPetition(db, s.sessionId, { kind: "player", id: "person-9" }, "TEST mend the bridge", null);
    castVote(db, p.petitionId, "citizen-1", "aye");
    // Corrupt/manual row: petition gone, no FK to stop it.
    db.prepare("INSERT INTO council_votes (petition_id, member_id, vote, cast_at) VALUES (?,?,?,?)")
      .run("cp_missing_petition", "citizen-1", "nay", Math.floor(NOW / 1000));
    const page = townCitizen(db, { userId: "p1", id: "citizen-1", now: NOW, limit: 20, offset: 0 });
    assert.equal(page.activity.length, 1, "only the joined vote can show");
    assert.equal(page.activity[0].type, "vote");
    assert.equal(page.total, 1, "count joins petitions: orphan counted nowhere");
    assert.equal(page.hasMore, false);
  });
});
