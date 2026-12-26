// Realm councils sit when somebody asks them something, not on a timer
// (emergent/concordia-cycles.js, lib/council-engine.js).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { runCouncilSessionCycle } from "../emergent/concordia-cycles.js";
import registerRealmCouncilMacros from "../domains/realm-council.js";

const db = new Database(":memory:");
await runMigrations(db);
db.pragma("foreign_keys = OFF");
const macros = new Map();
registerRealmCouncilMacros((_d, name, fn) => macros.set(name, fn));
const as = (userId, name, input) => macros.get(name)({ db, actor: { userId } }, input);

const season = (idx) => {
  db.exec("DELETE FROM world_seasons");
  db.prepare("INSERT INTO world_seasons (world_id, season_idx, year_n, transitioned_at) VALUES ('concordia-hub', ?, 1, ?)").run(idx, 1000 + idx);
};
const sessions = (status) => db.prepare("SELECT realm_id FROM council_sessions WHERE status = ? ORDER BY realm_id").pluck().all(status);
const oldSession = (id, realm, idx) => db.prepare("INSERT INTO council_sessions (id, realm_id, season_id, year, status) VALUES (?, ?, ?, 1, 'open')").run(id, realm, idx);

beforeEach(() => {
  db.exec("DELETE FROM council_sessions; DELETE FROM council_petitions; DELETE FROM council_votes; DELETE FROM realms");
  for (const id of ["north", "south"]) db.prepare("INSERT INTO realms (id, name, world_id) VALUES (?, ?, 'concordia-hub')").run(id, id);
  season(2);
});

test("a season with no petitions opens no sessions", async () => {
  const r = await runCouncilSessionCycle({ db });
  assert.equal(r.ok, true);
  assert.equal(r.opened, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM council_sessions").pluck().get(), 0);
});

test("one petition opens one session, for that realm only, and stays with it", async () => {
  const filed = await as("ana", "submit_petition", { realmId: "north", topic: "Mend the bridge" });
  assert.equal(filed.ok, true, JSON.stringify(filed));
  assert.equal(filed.waiting, true);
  assert.deepEqual(sessions("open"), [], "it waits for the council to sit");

  assert.equal((await runCouncilSessionCycle({ db })).opened, 1);
  assert.deepEqual(sessions("open"), ["north"]);
  const { petitions } = await as("ben", "list_petitions", { sessionId: filed.sessionId });
  // Town Square projection: another member sees a label, never ana's id.
  assert.deepEqual(petitions.map((p) => [p.petitioner, p.topic]), [["a Concord member", "Mend the bridge"]]);
  assert.ok(!("petitioner_id" in petitions[0]), "petitioner id never leaves the server");
  const own = await as("ana", "list_petitions", { sessionId: filed.sessionId });
  assert.equal(own.petitions[0].petitioner, "you");

  assert.equal((await runCouncilSessionCycle({ db })).opened, 0, "an open session isn't opened again");
  const second = await as("ben", "submit_petition", { realmId: "north", topic: "Lower the toll" });
  assert.equal(second.sessionId, filed.sessionId);
  assert.equal(second.waiting, false, "a sitting council hears it straight away");
});

test("an agenda item is enough to open a session", async () => {
  db.prepare("INSERT INTO council_sessions (id, realm_id, season_id, year, status, agenda_json) VALUES ('planned', 'south', 2, 1, 'scheduled', '[\"harvest\"]')").run();
  assert.equal((await runCouncilSessionCycle({ db })).opened, 1);
  assert.deepEqual(sessions("open"), ["south"]);
});

test("a petition still waiting when the season turns is heard in the next one", async () => {
  await as("ana", "submit_petition", { realmId: "north", topic: "Mend the bridge" });
  season(3);
  assert.equal((await runCouncilSessionCycle({ db })).opened, 1);
  const now = db.prepare("SELECT s.season_id, s.status, p.resolution FROM council_petitions p JOIN council_sessions s ON s.id = p.session_id").all();
  assert.deepEqual(now, [{ season_id: 3, status: "open", resolution: null }]);
  assert.deepEqual(sessions("scheduled"), []);
});

test("a petition doesn't join a session whose season is over", async () => {
  oldSession("old-north", "north", 1);
  const filed = await as("ana", "submit_petition", { realmId: "north", topic: "Mend the bridge" });
  assert.equal(filed.waiting, true);
  const r = await runCouncilSessionCycle({ db });
  assert.deepEqual([r.opened, r.closed], [1, 1]);
  assert.equal(db.prepare("SELECT resolution FROM council_petitions").pluck().get(), null, "it wasn't set aside unheard");
});

test("empty sessions left open from a past season are closed", async () => {
  oldSession("old-north", "north", 1);
  oldSession("old-south", "south", 1);
  db.exec("DELETE FROM realms"); // even when the realm is gone
  const r = await runCouncilSessionCycle({ db });
  assert.equal(r.closed, 2);
  assert.deepEqual(sessions("open"), []);
});

test("a realm that doesn't exist can't be petitioned", async () => {
  assert.equal((await as("ana", "submit_petition", { realmId: "nowhere", topic: "Hello" })).reason, "realm_not_found");
  assert.equal((await as(null, "submit_petition", { realmId: "north", topic: "Hello" })).reason, "no_user");
  assert.equal(db.prepare("SELECT COUNT(*) FROM council_sessions").pluck().get(), 0);
});
