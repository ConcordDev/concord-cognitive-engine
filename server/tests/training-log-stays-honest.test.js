// The training log names a real domain, and an empty answer is never a good one (PR-A7).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { logBrainInteraction, resolveBrainInteraction, resolvePendingOutcomes } from "../lib/brain-training/interaction-log.js";
import { setTrainingConsent } from "../lib/brain-training/user-consent.js";

const DREAM = "Dream about everything you noticed today and write what it might mean, in your own voice.";
let model, db;

before(async () => {
  model = http.createServer((req, res) => {
    if (req.url !== "/api/chat") { res.writeHead(200).end(JSON.stringify({ models: [] })); return; }
    req.resume().on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: { role: "assistant", content: "ok" }, prompt_eval_count: 30, eval_count: 12, done: true }));
    });
  });
  await new Promise((r) => model.listen(0, "127.0.0.1", r));
  for (const b of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${b}_URL`] = `http://127.0.0.1:${model.address().port}`;
  db = new Database(":memory:");
  await runMigrations(db);
  db.pragma("foreign_keys = OFF");
});
after(() => { model?.closeAllConnections?.(); model?.close(); });

const row = (id) => db.prepare("SELECT * FROM brain_interactions WHERE id = ?").get(id);
const log = (over) => logBrainInteraction(db, { brainId: "utility", userId: "u1", prompt: "hi", response: { content: "a real answer", model: "m" }, domain: "chat", ...over });
const age = (id, sec) => db.prepare("UPDATE brain_interactions SET created_at = unixepoch() - ? WHERE id = ?").run(sec, id);

test("a call with a long request and no lens stores no domain; with a lens, the lens", async () => {
  const { infer } = await import("../lib/inference/index.js");
  const plain = await infer({ role: "utility", intent: DREAM, callerId: "u1" }, db);
  assert.equal(row(plain._interactionId).domain, null);
  const inLens = await infer({ role: "utility", intent: DREAM, callerId: "u1", lensContext: { lens: "game-design" } }, db);
  assert.equal(row(inLens._interactionId).domain, "game-design");
});

test("a sentence passed as the domain is not stored, from any caller", () => {
  assert.equal(row(log({ domain: DREAM })).domain, null);
  assert.equal(row(log({ domain: "concordia-narrative" })).domain, "concordia-narrative");
});

test("an empty answer followed by another call is not marked positive; a real one still is", () => {
  const user = "u-followup";
  const empty = { object: { content: "", model: "m", steps: 1 }, blank: { content: "  \n" }, nothing: null };
  const ids = Object.fromEntries(Object.entries(empty).map(([k, response]) => [k, log({ userId: user, response })]));
  const good = log({ userId: user });
  for (const id of [...Object.values(ids), good]) age(id, 3000);
  age(log({ userId: user }), 2900);
  const r = resolvePendingOutcomes(db);
  for (const [k, id] of Object.entries(ids)) assert.equal(row(id).outcome, "negative", k);
  assert.equal(row(good).outcome, "positive");
  assert.equal(r.negative, 3);
});

test("the same holds when the text itself is stored, and for older rows", () => {
  const user = "u-consent";
  setTrainingConsent(db, user, "yes");
  const stored = log({ brainId: "repair", userId: user, domain: "repair", response: { content: "", model: "m" } });
  assert.ok(row(stored).response_json, "stored with its text");
  const old = "bi_old";
  db.prepare("INSERT INTO brain_interactions (id, brain_id, user_id, prompt_hash, prompt_json, response_json, outcome) VALUES (?, 'utility', ?, 'h', '\"hi\"', NULL, 'pending')").run(old, user);
  for (const id of [stored, old]) age(id, 3000);
  age(log({ userId: user }), 2900);
  resolvePendingOutcomes(db);
  assert.equal(row(stored).outcome, "negative");
  assert.equal(row(old).outcome, "negative");
});

test("no other signal can make an empty answer positive, and settled rows stay as they are", () => {
  const id = log({ response: { content: "" } });
  resolveBrainInteraction(db, id, "positive", { source: "dtu_citation" });
  assert.equal(row(id).outcome, "negative");
  db.prepare("UPDATE brain_interactions SET outcome = 'positive' WHERE id = ?").run(id);
  resolvePendingOutcomes(db);
  assert.equal(row(id).outcome, "positive");
});
