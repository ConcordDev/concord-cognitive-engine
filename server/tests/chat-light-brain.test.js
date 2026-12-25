// Greetings may go to a lighter model, when one is set (PR-F11). Real server,
// real socket, and a stand-in model host that records what it is sent.
import { describe, test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

const LIGHT = "gpt-oss:20b"; const MAIN = "gpt-oss:120b";
const sent = [];
let lightAnswer; // null = the light model fails
const brain = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.statusCode = 404; return res.end("{}"); }
    const body = JSON.parse(raw);
    sent.push(body);
    if (body.model === LIGHT && lightAnswer === null) { res.statusCode = 500; return res.end('{"error":"down"}'); }
    const content = body.model === LIGHT ? lightAnswer : "Main brain here.";
    return res.end(`${JSON.stringify({ model: body.model, message: { role: "assistant", content }, done: true, done_reason: "stop" })}\n`);
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
const url = `http://127.0.0.1:${brain.address().port}`;
const PORT = 17400 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-light-"));
Object.assign(process.env, {
  NODE_ENV: "test", CONCORD_FORCE_LISTEN: "true", PORT: String(PORT), CONCORD_AI_INTENSITY: "normal", CONCORD_CHAT_HUMANIZE: "0",
  DATA_DIR: dir, DB_PATH: path.join(dir, "t.db"), CONCORD_RATE_LIMIT_BYPASS: "1", CONCORD_LOAD_SHED_ENABLED: "0",
  BRAIN_CONSCIOUS_URL: url, BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_REPAIR_URL: url,
  BRAIN_CONSCIOUS_MODEL: MAIN, CONCORD_GPT_OSS_THINK: "high",
});
delete process.env.CONCORD_NO_LISTEN;
delete process.env.CONCORD_CHAT_LIGHT_MODEL;
const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
const { setSetting } = await import("../lib/ai-cost-settings.js");

const sockets = [];
let user;
before(async () => {
  T.BRAIN.conscious.enabled = true;
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* booting */ }
    assert.ok(i < 100, "server did not start");
    await new Promise((r) => { setTimeout(r, 300); });
  }
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "lightuser", email: "lightuser@example.test", password: "Light_Chat_12345!", dateOfBirth: "1990-01-01" }),
  });
  const j = await res.json();
  assert.ok(j.token && j.user?.id, JSON.stringify(j));
  user = { token: j.token, id: j.user.id };
  // This file sends a minute's worth of messages in a second.
  setSetting(db(), "ai_allowance.person_calls_per_minute", 1000);
});
beforeEach(() => { sent.length = 0; lightAnswer = "Hey! Good to see you."; process.env.CONCORD_CHAT_LIGHT_MODEL = LIGHT; });
after(() => { for (const s of sockets) s.terminate(); brain.closeAllConnections?.(); brain.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let n = 0;
const db = () => T.makeCtx(null).db;
function saved(sessionId) {
  return JSON.parse(db().prepare("SELECT meta_json FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1").get(sessionId).meta_json);
}
async function chat(prompt, sessionId = `light-${++n}`, extra = {}) {
  const out = await T.runMacro("chat", "respond", { prompt, sessionId, ...extra }, { ...T.makeCtx(null), actor: { userId: user.id, role: "member" } });
  return { reply: out.reply, brain: saved(sessionId).brain, sessionId };
}
/** Only the requests that carry this message: other brains also work after a reply. */
const models = (prompt) => sent.filter((b) => b.messages?.at(-1)?.role === "user" && String(b.messages.at(-1).content).includes(prompt)).map((b) => b.model);
function live(prompt, sessionId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace("http", "ws")}/socket.io/?EIO=4&transport=websocket`);
    sockets.push(ws);
    ws.on("error", reject);
    ws.on("message", (m) => {
      const s = String(m);
      if (s.startsWith("0")) ws.send(`40${JSON.stringify({ token: user.token })}`);
      else if (s.startsWith("44")) reject(new Error(s));
      else if (s.startsWith("40")) ws.send(`42${JSON.stringify(["chat:message", { sessionId, prompt }])}`);
      else if (s === "2") ws.send("3");
      else if (s.startsWith("42") && s.includes("chat:complete")) resolve(JSON.parse(s.slice(2))[1]);
    });
  });
}
const usedToday = () => db().prepare("SELECT calls FROM ai_usage_daily WHERE scope = 'conscious_free' AND subject = '*'").get()?.calls || 0;

// One at a time: they share the stand-in model and one person's settings.
describe("the light chat model", { concurrency: 1 }, () => {
test("greetings go to the light model at its lowest reasoning level, as the same persona", async () => {
  for (const hi of ["yo", "what's up"]) {
    sent.length = 0;
    const r = await chat(hi);
    assert.deepEqual([r.reply, r.brain], ["Hey! Good to see you.", "light"], hi);
    assert.deepEqual(models(hi).slice(0, 1), [LIGHT]);
    const light = sent.find((b) => b.model === LIGHT);
    assert.equal(light.think, "low");
    process.env.CONCORD_CHAT_LIGHT_MODEL = "";
    sent.length = 0;
    await chat(hi);
    const main = sent.find((b) => b.model === MAIN);
    assert.equal(light.messages[0].content.slice(0, 400), main.messages[0].content.slice(0, 400));
    process.env.CONCORD_CHAT_LIGHT_MODEL = LIGHT;
  }
});

test("real questions go to the conscious brain", async () => {
  for (const ask of ["Explain how MEGA consolidation works", "what does the studio lens do", "research the history of tide tables and cite sources"]) {
    sent.length = 0;
    const r = await chat(ask);
    assert.equal(r.brain, "conscious", ask);
    assert.ok(!sent.some((b) => b.model === LIGHT), ask);
  }
});

test("with no light model set, everything goes to the conscious brain", async () => {
  delete process.env.CONCORD_CHAT_LIGHT_MODEL;
  const r = await chat("yo");
  assert.deepEqual([r.reply, r.brain], ["Main brain here.", "conscious"]);
  assert.ok(!sent.some((b) => b.model === LIGHT));
});

test("a light model that fails, hedges or wants a tool: the conscious brain answers the same turn, counted once", async () => {
  for (const bad of [null, "", "I'm not sure what you mean.", '[TOOL_CALL: {"tool":"web_search"}]']) {
    lightAnswer = bad; sent.length = 0;
    const before = usedToday();
    const r = await chat("hello");
    assert.deepEqual([r.reply, r.brain], ["Main brain here.", "conscious"], String(bad));
    assert.ok(sent.some((b) => b.model === LIGHT));
    assert.equal(usedToday() - before, 1);
  }
});

test("saying it was wrong, asking again or carrying on a real conversation goes to the conscious brain", async () => {
  for (const next of ["that's wrong", "go deeper", "no"]) {
    const first = await chat("yo");
    assert.equal(first.brain, "light");
    assert.equal((await chat(next, first.sessionId)).brain, "conscious", next);
  }
  const first = await chat("yo");
  assert.equal((await chat("yo", first.sessionId, { regenerate: true })).reply, "Main brain here.", "the retry button");
  const real = await chat("Explain how MEGA consolidation works");
  assert.equal((await chat("thanks", real.sessionId)).brain, "conscious");
});

test("the live chat follows the same rules", async () => {
  const hi = await live("yo", "live-1");
  assert.deepEqual([hi.response, saved("live-1").brain], ["Hey! Good to see you.", "light"]);
  assert.equal(sent.find((b) => b.model === LIGHT).think, "low");
  lightAnswer = null;
  const again = await live("hey there you good", "live-2");
  assert.deepEqual([again.response, saved("live-2").brain], ["Main brain here.", "conscious"]);
  const real = await live("Explain how MEGA consolidation works", "live-3");
  assert.deepEqual([real.response, saved("live-3").brain], ["Main brain here.", "conscious"]);
});

test("someone using their own key keeps their own model", async () => {
  const c = db();
  c.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, active) VALUES (?, 'conscious', 'openai', 'my-model', 1)").run(user.id);
  c.prepare("UPDATE users SET own_key_mode = 'stop' WHERE id = ?").run(user.id);
  const { ownKeyProvider } = await import("../lib/own-key.js");
  assert.equal(ownKeyProvider(c, user.id, "conscious"), "openai", "the test's own set-up");
  await chat("yo");
  assert.ok(!sent.some((b) => b.model === LIGHT));
});

test("ten sample messages", async () => {
  const { pickBrain } = await import("../lib/chat/light-brain.js");
  const said = (q, a) => [{ role: "user", content: q }, { role: "assistant", content: a }];
  const rows = [
    ["yo", [], "light"], ["what's up", [], "light"], ["hey, how are you?", [], "light"], ["thanks!", said("yo", "Hey!"), "light"],
    ["thanks!", said("Explain tides", "The moon pulls the water."), "conscious"],
    ["yes", said("yo", "Hey! Want me to build a bracket?"), "conscious"],
    ["Explain how MEGA consolidation works", [], "conscious"], ["open my budget", [], "conscious"],
    ["how are you calculating beam load", [], "conscious"], ["that's wrong", said("yo", "Hey!"), "conscious"],
  ];
  for (const [prompt, messages, want] of rows) assert.equal(pickBrain({ prompt, messages }).brain, want, prompt);
});
});
