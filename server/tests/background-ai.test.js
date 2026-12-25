// server/tests/background-ai.test.js
//
// lib/background-ai.js: work nobody asked for keeps to a pace, stops at a dead
// model, and leaves one telemetry row in a hundred. A person's call does none of it.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { configureAiAllowance, peopleFromDb } from "../lib/ai-allowance.js";
import { runAsAiCaller } from "../lib/ai-caller.js";
import { throughAiCheckpoint } from "../lib/ai-checkpoint.js";
import * as bg from "../lib/background-ai.js";
import { infer } from "../lib/inference/index.js";
import { recordInferenceSpan, aggregateInferenceCosts } from "../lib/inference-metering.js";
import { meterInferenceWithBilling } from "../lib/runtime/inference-billing-bridge.js";
import { aggregateBilledTelemetry } from "../lib/runtime/provider-billing.js";
import { _resetPeopleForTest, configurePeople, isTestUser, markActivity, personHere } from "../lib/presence-idle.js";
import { registerHeartbeat, runHeartbeatModuleNow } from "../emergent/heartbeat-registry.js";
import { MinorAgentScheduler } from "../emergent/minor-agent-scheduler.js";

const ENV = ["CONCORD_BACKGROUND_AI", "CONCORD_BACKGROUND_AI_CAPS", "CONCORD_BACKGROUND_AI_PER_HOUR", "CONCORD_BACKGROUND_AI_IDLE_PER_HOUR", "CONCORD_BACKGROUND_SPAN_SAMPLE", "CONCORD_TEST_ACCOUNTS"];
const HOUR = 3_600_000;
let db, here, sent, answer;
const body = JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }], options: { num_predict: 5 } });
const ask = () => throughAiCheckpoint({ target: "http://brain/api/chat m", slot: "subconscious", bodyText: body, generate: false,
  send: async () => { sent++; return typeof answer === "function" ? answer() : Response.json({ message: { content: "ok" }, prompt_eval_count: 3, eval_count: 2 }, { status: answer }); } });
const person = (fn) => runAsAiCaller({ userId: "u1", feature: "chat" }, fn);

db = new Database(":memory:");
await runMigrations(db);
db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES ('u1', 'ana', 'ana@mail.com', 'x', '2026-01-01T00:00:00Z')").run();

beforeEach(() => {
  for (const k of ENV) delete process.env[k];
  bg._resetBackgroundAiForTest(); here = false; sent = 0; answer = 200;
  db.exec("DELETE FROM ai_usage_daily; DELETE FROM inference_spans; DELETE FROM provider_billing_telemetry");
  configureAiAllowance({ db }); bg.configureBackgroundAi({ peopleHere: () => here });
});
afterEach(() => { configureAiAllowance({}); bg._resetBackgroundAiForTest(); });

describe("the pace", () => {
  it("is a trickle with nobody here, however many subsystems ask", async () => {
    for (let i = 0; i < 40; i++) await bg.runAsBackground(`job-${i % 8}`, ask);
    assert.equal(sent, 6);
    const r = await bg.runAsBackground("job-1", ask);
    assert.equal(r.status, 429); assert.equal((await r.json()).error, "background_ai_paused");
  });
  it("opens up when somebody is here, with a cap for each subsystem", async () => {
    here = true; process.env.CONCORD_BACKGROUND_AI_CAPS = "dream:3,naming:0"; process.env.CONCORD_BACKGROUND_AI_PER_HOUR = "10";
    for (let i = 0; i < 20; i++) { await bg.runAsBackground("dream", ask); await bg.runAsBackground("observe", ask); await bg.runAsBackground("naming", ask); }
    const s = bg.backgroundAiStatus();
    assert.equal(s.level, "normal"); assert.equal(s.subsystems.dream.admitted, 3); assert.equal(s.subsystems.observe.admitted, 10); assert.equal(s.subsystems.naming.admitted, 0);
    assert.deepEqual(s.subsystems.dream.refused, { subsystem_cap: 17 });
  });
  it("can be switched off or held at idle, and a typo is not full pace", async () => {
    here = true;
    process.env.CONCORD_BACKGROUND_AI = "off"; await ask(); assert.equal(sent, 0);
    process.env.CONCORD_BACKGROUND_AI = "idle"; assert.equal(bg.backgroundAiLevel(), "idle");
    process.env.CONCORD_BACKGROUND_AI = "nromal"; assert.equal(bg.backgroundAiLevel(), "idle");
  });
  it("never refuses a person, even when switched off", async () => {
    process.env.CONCORD_BACKGROUND_AI = "off";
    for (let i = 0; i < 15; i++) assert.equal((await person(ask)).status, 200);
    assert.equal((await runAsAiCaller({ userId: "anon" }, ask)).status, 200);
    assert.equal(sent, 16);
    assert.equal((await runAsAiCaller({ userId: "system" }, ask)).status, 429, "an id that is no account is background work");
  });
  it("forgets calls after an hour", () => {
    const t = Date.now(); for (let i = 0; i < 6; i++) assert.ok(bg.admitBackgroundAi("a", t).ok);
    assert.equal(bg.admitBackgroundAi("a", t + HOUR - 1).ok, false); assert.ok(bg.admitBackgroundAi("a", t + HOUR + 1).ok);
  });
  it("limits nothing in a script that never set it up", async () => {
    bg._resetBackgroundAiForTest(); for (let i = 0; i < 30; i++) await ask(); assert.equal(sent, 30);
  });
  it("keeps an exact daily count for each subsystem", async () => {
    await bg.runAsBackground("dream", ask); await bg.runAsBackground("dream", ask); await person(ask);
    const rows = db.prepare("SELECT subject, calls FROM ai_usage_daily WHERE scope = 'ai_allowance_feature' ORDER BY subject").all();
    assert.deepEqual(rows, [{ subject: "background:dream", calls: 2 }, { subject: "chat", calls: 1 }]);
  });
});

describe("who counts as here", () => {
  beforeEach(_resetPeopleForTest); afterEach(_resetPeopleForTest);
  it("asks the database whose agent an account is, and shares the time between server processes", () => {
    db.prepare("INSERT OR IGNORE INTO users (id, username, email, password_hash, created_at, agent_owner_id) VALUES ('ag', 'ana_agent', 'ag@mail.com', 'x', '2026-01-01T00:00:00Z', 'u1')").run();
    configurePeople(peopleFromDb());
    markActivity({ authed: true, user: { id: "ag", username: "ana_agent" } }); assert.equal(personHere(60_000), false);
    markActivity({ authed: true, user: { id: "u1", username: "ana" } }); assert.equal(personHere(60_000), true);
    _resetPeopleForTest(); assert.equal(personHere(60_000), false); configurePeople(peopleFromDb()); assert.equal(personHere(60_000), true, "another process sees it");
    db.exec("DELETE FROM ai_cost_settings WHERE key = 'person_last_seen_ms'");
  });
  it("is a real person, not a key, an agent or a test account", () => {
    markActivity({ authed: true }); assert.equal(personHere(60_000), false, "an API key");
    for (const u of [{ id: "1", role: "test" }, { id: "2", email: "walk@example.com" }, { id: "3", email: "a@qa.test" }, { id: "4", agent_owner_id: "u1" }]) { markActivity({ authed: true, user: u }); assert.equal(personHere(60_000), false, JSON.stringify(u)); }
    process.env.CONCORD_TEST_ACCOUNTS = "Walker, x"; assert.ok(isTestUser({ id: "5", username: "walker" }));
    assert.equal(isTestUser({ id: "6", username: "tester", email: "tess@contest.com" }), false);
    markActivity({ authed: true, user: { id: "u1", username: "ana", email: "ana@mail.com" } }); assert.equal(personHere(60_000), true);
  });
});

describe("a model that is down", () => {
  it("is left alone after three failures, for longer each time, and tried once in between", () => {
    const t = 1_000_000, k = "x"; for (let i = 0; i < 2; i++) bg.noteTarget(k, 404, t); assert.equal(bg.targetStopped(k, t), null);
    bg.noteTarget(k, 404, t); assert.equal(bg.targetStopped(k, t), 5 * 60_000);
    let at = t; for (const min of [5, 10, 20, 40, 80, 160, 320, 360, 360]) {
      assert.equal(bg.targetStopped(k, at + min * 60_000 - 1), 1, `${min} min`);
      at += min * 60_000; assert.equal(bg.targetStopped(k, at), null, "one try"); assert.ok(bg.targetStopped(k, at), "only one"); bg.noteTarget(k, 404, at);
    }
    bg.noteTarget(k, 200, at); assert.equal(bg.targetStopped(k, at), null);
  });
  for (const [name, a] of [["404", 404], ["503", 503], ["no connection", () => { throw new TypeError("fetch failed"); }]]) {
    it(`stops background calls after ${name}, and a person's success brings it back`, async () => {
      here = true; answer = a;
      for (let i = 0; i < 12; i++) await bg.runAsBackground("dream", ask).catch(() => {});
      assert.equal(sent, 3); assert.equal(bg.backgroundAiStatus().leftAlone.length, 1);
      answer = 200; assert.equal((await person(ask)).status, 200); assert.equal((await bg.runAsBackground("dream", ask)).status, 200);
    });
  }
  it("a refusal, a bad request or a limit is not a dead model", () => { for (const s of [400, 401, 429]) for (let i = 0; i < 5; i++) bg.noteTarget("y", s); assert.equal(bg.targetStopped("y"), null); });
});

describe("telemetry", () => {
  it("keeps about one background call in a hundred, every one of a person's, and scales the totals back", async () => {
    const N = 20_000; for (let i = 0; i < N; i++) recordInferenceSpan(db, { inferenceId: `b${i}`, spanType: "infer", modelUsed: "m", brainUsed: "subconscious", tokensIn: 10, tokensOut: 1 });
    const kept = db.prepare("SELECT COUNT(*) AS n FROM inference_spans").get().n; assert.ok(kept > 130 && kept < 270, `${kept}`);
    await person(async () => { for (let i = 0; i < 50; i++) recordInferenceSpan(db, { inferenceId: `p${i}`, tokensIn: 10 }); });
    const a = aggregateInferenceCosts(db); assert.equal(a.calls, kept * 100 + 50); assert.equal(a.tokensIn, kept * 1000 + 500); assert.equal(a.byBrain.subconscious.calls, kept * 100);
  });
  it("samples billing with its span, except for a mission that is being measured", () => {
    for (let i = 0; i < 3000; i++) meterInferenceWithBilling(db, { inferenceId: `b${i}`, modelUsed: "m", tokensIn: 10, tokensOut: 1 });
    const spans = db.prepare("SELECT COUNT(*) AS n FROM inference_spans").get().n, bills = db.prepare("SELECT COUNT(*) AS n FROM provider_billing_telemetry").get().n;
    assert.ok(spans > 10 && spans < 60); assert.equal(bills, spans); const all = aggregateBilledTelemetry(db); assert.equal(all.invocations, bills * 100); assert.equal(all.promptTokens, bills * 1000);
    for (let i = 0; i < 5; i++) meterInferenceWithBilling(db, { missionId: "ms", stepIndex: i, modelUsed: "m", tokensIn: 10 }); assert.equal(aggregateBilledTelemetry(db, { missionId: "ms" }).invocations, 5);
  });
  it("can keep all or none", () => {
    process.env.CONCORD_BACKGROUND_SPAN_SAMPLE = "1"; recordInferenceSpan(db, { spanType: "infer" }); assert.equal(db.prepare("SELECT span_type FROM inference_spans").get().span_type, "infer");
    process.env.CONCORD_BACKGROUND_SPAN_SAMPLE = "0"; for (let i = 0; i < 500; i++) recordInferenceSpan(db, {}); assert.equal(db.prepare("SELECT COUNT(*) AS n FROM inference_spans").get().n, 1);
  });
});

describe("where work starts", () => {
  it("names a heartbeat's calls after the heartbeat", async () => {
    let seen = null; registerHeartbeat("bg-ai-probe", { frequency: 1, handler: async () => { await null; seen = bg.currentSubsystem(); } });
    await runHeartbeatModuleNow("bg-ai-probe", { state: {}, db }); assert.equal(seen, "bg-ai-probe");
  });
  it("puts a citizen's task back, untouched, instead of failing it", async () => {
    process.env.CONCORD_BACKGROUND_AI = "off"; const r = await infer({ role: "subconscious", intent: "hi", callerId: "emergent:e1:communication" }, db);
    assert.equal(r.error, "bg_governor_denied:background_ai_off"); assert.equal(r.finalText, "");
  });
  it("answers a person whose request makes a citizen speak, whatever the pace", async () => {
    process.env.CONCORD_BACKGROUND_AI = "off"; const real = globalThis.fetch;
    globalThis.fetch = async (url) => /api\/chat/.test(String(url)) ? Response.json({ message: { content: "Hello Ana." } }) : Response.json({ models: [] });
    try { assert.equal((await person(() => infer({ role: "subconscious", intent: "hi", callerId: "emergent:e1:communication" }, db))).finalText, "Hello Ana."); } finally { globalThis.fetch = real; }
  });
  it("names a call after the work, never after an id", () => {
    assert.deepEqual(["emergent:em_12:dream", "world:npc:dialogue", "npc:npc_0042", "", undefined].map(bg.subsystemOf), ["dream", "world:npc:dialogue", "npc", null, null]);
  });
  it("treats a model being left alone as a wait, not a failed task, and writes nothing", async () => {
    here = true; const real = globalThis.fetch; let hits = 0;
    globalThis.fetch = async (url, init) => /api\/chat/.test(String(url)) ? throughAiCheckpoint({ target: "chat", slot: "subconscious", bodyText: init.body, generate: false, send: async () => { hits++; return new Response("{}", { status: 404 }); } }) : Response.json({ models: [] });
    try {
      const say = () => infer({ role: "subconscious", intent: "hi", callerId: "emergent:e1:communication" }, db);
      for (let i = 0; i < 3; i++) assert.match((await say()).error, /HTTP 404/);
      const rows = () => db.prepare("SELECT COUNT(*) AS n FROM brain_interactions").get().n, before = rows();
      for (let i = 0; i < 10; i++) assert.equal((await say()).error, "bg_governor_denied:model_left_alone");
      assert.equal(hits, 3); assert.equal(rows(), before);
    } finally { globalThis.fetch = real; }
  });
  it("doesn't tick the citizens at all once the trickle is spent", async () => {
    const s = new MinorAgentScheduler(null, null); let ticks = 0; s.agents.set("a", { tick: async () => { ticks++; } });
    await s.tickAll(); assert.equal(ticks, 1); for (let i = 0; i < 6; i++) bg.admitBackgroundAi("x"); await s.tickAll(); assert.equal(ticks, 1); here = true; await s.tickAll(); assert.equal(ticks, 2);
  });
});
