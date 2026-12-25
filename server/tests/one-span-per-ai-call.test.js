// One stored row per AI call, one per hundred background calls, and cost
// totals that still count every call (PR-A6).
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import Database from "better-sqlite3";
import express from "express";
import { runMigrations } from "../migrate.js";

let model, db, off, infer, setModel;
const reply = { status: 200 };
const load = (p) => import(p);

before(async () => {
  model = http.createServer((req, res) => {
    if (req.url !== "/api/chat") { res.writeHead(200).end(JSON.stringify({ models: [] })); return; }
    req.resume().on("end", () => {
      if (reply.status !== 200) { res.writeHead(reply.status).end("{}"); return; }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: { role: "assistant", content: "ok" }, prompt_eval_count: 30, eval_count: 12, done: true }));
    });
  });
  await new Promise((r) => model.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${model.address().port}`;
  for (const b of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${b}_URL`] = url;
  delete process.env.BRAIN_BACKGROUND_URL;
  process.env.CONCORD_BG_GOVERNOR = "shadow";
  db = new Database(":memory:");
  await runMigrations(db);
  db.pragma("foreign_keys = OFF");
  ({ infer } = await load("../lib/inference/index.js"));
  const { wireSpanPersistence } = await load("../lib/inference/thread-manager.js");
  off = wireSpanPersistence(db);
  setModel = (status) => { reply.status = status; };
});
after(() => { off?.(); model?.closeAllConnections?.(); model?.close(); });
beforeEach(() => { setModel(200); });

const clear = async () => {
  const { flushSpanTally } = await load("../lib/inference-metering.js");
  const { flushBillingTally } = await load("../lib/runtime/provider-billing.js");
  flushSpanTally?.(db); flushBillingTally?.(db);
  db.exec("DELETE FROM inference_spans; DELETE FROM provider_billing_telemetry");
};
const spans = () => db.prepare("SELECT * FROM inference_spans ORDER BY id").all();
const bills = () => db.prepare("SELECT * FROM provider_billing_telemetry ORDER BY id").all();
const ask = (over = {}) => infer({ role: "conscious", intent: "hello", callerId: "user_1", ...over }, db);
const background = (i = 0) => ask({ role: "subconscious", callerId: `emergent:e${i % 7}:observe` });

test("one call stores one row, with who called and what it cost", async () => {
  await clear();
  const r = await ask();
  assert.equal(r.finalText, "ok");
  assert.equal(spans().length, 1);
  const [row] = spans();
  assert.equal(row.inference_id, r.inferenceId);
  assert.equal(row.span_type, "finish");
  assert.equal(row.caller_id, "user_1");
  assert.deepEqual([row.tokens_in, row.tokens_out, row.calls], [30, 12, 1]);
  assert.equal(bills().length, 1);
});

test("a hundred background calls store one row that carries all of them", async () => {
  await clear();
  for (let i = 0; i < 100; i++) await background(i);
  assert.equal(spans().length, 1);
  const [row] = spans();
  assert.deepEqual([row.calls, row.tokens_in, row.tokens_out], [100, 3000, 1200]);
  assert.equal(row.caller_id, "emergent:*:observe");
  assert.equal(bills().length, 0);
});

test("the cost totals count every call, stored yet or not", async () => {
  await clear();
  for (let i = 0; i < 130; i++) await background(i);
  for (let i = 0; i < 3; i++) await ask();
  const { aggregateInferenceCosts } = await load("../lib/inference-metering.js");
  const { computeInferenceCost } = await load("../lib/inference/cost-model.js");
  const agg = aggregateInferenceCosts(db, { sinceHours: 1 });
  assert.equal(agg.calls, 133);
  assert.deepEqual([agg.tokensIn, agg.tokensOut], [133 * 30, 133 * 12]);
  assert.equal(agg.byBrain.subconscious.calls, 130);
  assert.equal(agg.byBrain.conscious.calls, 3);
  const model = (brain) => db.prepare("SELECT model_used m FROM inference_spans WHERE brain_used = ?").get(brain).m;
  const each = (brain, n) => n * computeInferenceCost(model(brain), 30, 12).totalCost;
  assert.ok(Math.abs(agg.costUsd - each("subconscious", 130) - each("conscious", 3)) < 1e-9);

  const { aggregateBilledTelemetry } = await load("../lib/runtime/provider-billing.js");
  const billed = aggregateBilledTelemetry(db, { path: "live" });
  assert.equal(billed.invocations, 133);
  assert.equal(billed.promptTokens, 133 * 30);
  assert.equal(bills().length, 4, "three for the person, one for all the background work");
});

test("a background failure always gets its own row", async () => {
  await clear();
  for (let i = 0; i < 5; i++) await background(i);
  setModel(500);
  let errors = 0;
  for (let i = 0; i < 3; i++) await background(i).then((r) => { if (r.error) errors++; }, () => { errors++; });
  assert.equal(errors, 3);
  const failed = spans().filter((s) => s.error);
  assert.equal(failed.length, 3);
  assert.ok(failed.every((s) => s.calls === 1));
});

test("the admin cost pages add up", async () => {
  await clear();
  for (let i = 0; i < 20; i++) await background(i);
  await ask();
  const { createInferenceDebugRouter } = await load("../routes/inference-debug.js");
  const app = express();
  app.use((req, _res, next) => { req.user = { id: "boss", role: "admin" }; next(); });
  app.use("/i", createInferenceDebugRouter({ db }));
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const get = async (p) => (await fetch(`http://127.0.0.1:${srv.address().port}/i${p}`)).json();
  try {
    const stats = await get("/spans/stats");
    const by = Object.fromEntries(stats.byBrain.map((b) => [b.brain_used, b]));
    assert.equal(by.subconscious.count, 20);
    assert.equal(by.subconscious.total_tokens_in, 600);
    assert.equal(by.conscious.count, 1);
    const costs = await get("/costs?days=1");
    assert.ok(costs.ok && costs.totalUsd > 0);
    assert.ok(costs.byCaller["emergent:*:observe"] > 0);
  } finally { srv.closeAllConnections?.(); srv.close(); }
});
