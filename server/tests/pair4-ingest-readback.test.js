// Pair 4 — ingest split-store + honest-dedup pin.
// The caller's ingested DTUs are stamped with a username-shaped owner
// while the lens ctx's uid is the account UUID; the read-back must match
// every stamped shape, recover text from the canonical body_json shape,
// and ingestText must report a title-gate refusal as a NAMED dedup
// instead of re-running the doomed create.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import registerIngestActions from "../domains/ingest.js";

function setup(macroRun) {
  const actions = new Map();
  registerIngestActions((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT, owner_user_id TEXT, creator_id TEXT, title TEXT, body_json TEXT, tags_json TEXT, lens_id TEXT, created_at TEXT)`);
  db.prepare(`INSERT INTO dtus (id, owner_user_id, creator_id, title, body_json, tags_json, lens_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run("dtu_probe1", "probeuser", null, "Probe Title", JSON.stringify({ content: "hello probe world" }), JSON.stringify(["ingested"]), null, "2026-12-01T00:00:00.000Z");
  globalThis._concordSTATE = { dtus: new Map() };
  const ctx = { actor: { userId: "uuid-1234", username: "probeuser" }, userId: "uuid-1234", db, macro: { run: macroRun } };
  return { actions, ctx };
}

test("listIngested finds the caller's DTUs under the username-shaped owner stamp", async () => {
  const { actions, ctx } = setup(async () => ({ result: { id: "dtu_new" } }));
  const list = await actions.get("ingest.listIngested")(ctx, { data: {} }, { limit: 100 });
  assert.equal(list.ok, true);
  assert.equal(list.result.total, 1);
  assert.equal(list.result.dtus[0].title, "Probe Title");
  assert.match(list.result.dtus[0].preview, /hello probe/);
  const byContent = await actions.get("ingest.listIngested")(ctx, { data: {} }, { limit: 100, q: "hello" });
  assert.equal(byContent.result.total, 1);
  const got = await actions.get("ingest.getIngested")(ctx, { data: {} }, { dtuId: "dtu_probe1" });
  assert.equal(got.ok, true);
  assert.equal(got.result.content, "hello probe world");
});

test("ingestText reports a repeat as a named dedup and never re-runs the create", async () => {
  // Count only create-shaped macro calls: the read-back legitimately
  // reads through the platform's dtu.list (main's unioned cure), so a
  // bare call counter would indict the read, not the write. The pin's
  // claim is that the doomed CREATE never runs for a deduped chunk.
  const createCalls = [];
  const { actions, ctx } = setup(async (domain, action) => { if (action === "create") createCalls.push(`${domain}.${action}`); return { result: { id: "dtu_new" } }; });
  const sameContent = await actions.get("ingest.ingestText")(ctx, { data: {} }, { text: "hello probe world", title: "Probe Title" });
  assert.equal(sameContent.ok, true);
  assert.equal(sameContent.result.dedupedCount, 1);
  assert.equal(sameContent.result.deduped[0].dtuId, "dtu_probe1");
  assert.deepEqual(createCalls, []);
  const sameTitle = await actions.get("ingest.ingestText")(ctx, { data: {} }, { text: "a different body entirely", title: "Probe Title" });
  assert.equal(sameTitle.ok, true);
  assert.equal(sameTitle.result.dedupedCount, 1);
  assert.equal(sameTitle.result.deduped[0].dtuId, "dtu_probe1");
  assert.deepEqual(createCalls, []);
});
