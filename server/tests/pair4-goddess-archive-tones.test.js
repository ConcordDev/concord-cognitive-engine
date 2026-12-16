// Pair 4 — goddess A3 pin: the archive's tone distribution must agree
// with the list it summarizes. Hermetic: node:sqlite stands in for
// better-sqlite3; a fake register collects the goddess verbs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import registerGoddessActions from "../domains/goddess.js";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE goddess_dispatches (id TEXT PRIMARY KEY, world_id TEXT, tone TEXT, ecosystem_score REAL, refusal_strength REAL, drift_kind TEXT, body TEXT, composed_at INTEGER)`);
  const ins = db.prepare(`INSERT INTO goddess_dispatches (id, world_id, tone, body, composed_at) VALUES (?, 'concordia-hub', ?, ?, ?)`);
  // 100 recent neutral (what a limit:100 list returns) + 60 older mixed
  // history the old aggregate wrongly folded into the chart.
  for (let i = 0; i < 100; i++) ins.run(`d_new_${i}`, "neutral", `fresh ${i}`, 2000000 + i);
  for (let i = 0; i < 40; i++) ins.run(`d_old_n_${i}`, "neutral", `old ${i}`, 1000000 + i);
  for (let i = 0; i < 20; i++) ins.run(`d_old_w_${i}`, "warm", `old warm ${i}`, 1000000 + i);
  return db;
}

test("archive toneCounts describe the returned rows, not the world history", async () => {
  const verbs = new Map();
  registerGoddessActions((domain, name, fn) => verbs.set(`${domain}.${name}`, fn));
  const archive = verbs.get("goddess.archive");
  const ctx = { db: makeDb(), actor: { userId: "u-test" } };

  const r = await archive(ctx, null, { worldId: "concordia-hub", limit: 100 });
  assert.equal(r.ok, true);
  assert.equal(r.result.count, 100);
  assert.deepEqual(r.result.toneCounts, { neutral: 100 });

  // A tone filter narrows both the list and its summary together.
  const w = await archive(ctx, null, { worldId: "concordia-hub", tone: "warm", limit: 100 });
  assert.equal(w.result.count, 20);
  assert.deepEqual(w.result.toneCounts, { warm: 20 });
});
