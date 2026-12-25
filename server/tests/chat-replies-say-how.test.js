// Each saved chat reply says how it was made (PR-F8).
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

const sent = [];
const ANSWER = "Heat leaves through the glazing after sunset, so fit a thermal curtain first and check the seals.";
const brain = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.statusCode = 404; return res.end("{}"); }
    sent.push(JSON.parse(raw));
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ message: { role: "assistant", content: ANSWER }, done: true, done_reason: "stop" }));
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
const url = `http://127.0.0.1:${brain.address().port}`;
Object.assign(process.env, {
  NODE_ENV: "test", CONCORD_NO_LISTEN: "true", CONCORD_AI_INTENSITY: "normal", CONCORD_CHAT_HUMANIZE: "0",
  BRAIN_CONSCIOUS_URL: url, BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_REPAIR_URL: url,
  BRAIN_CONSCIOUS_MODEL: "gpt-oss:20b", // takes a reasoning level
});
const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
const emb = await import("../embeddings.js");

const vec = new Float32Array(384); vec[7] = 1;
const dtu = (id, tier) => ({ id, tier, title: `Greenhouse heat ${tier}`, scope: "global", visibility: "public", status: "active", source: "user", tags: [], cretiHuman: "Most heat leaves through the glazing after sunset.", human: { summary: "" }, core: {}, meta: {} });
const HELD = [dtu("mega_gh", "mega"), dtu("hyper_gh", "hyper"), dtu("dtu_gh", "regular")];

before(() => { T.BRAIN.conscious.enabled = true; for (const d of HELD) T.STATE.dtus.set(d.id, d); });
beforeEach(() => {
  // The server registers its own embedder a moment after boot; the last one wins.
  emb.setLocalEmbedder({ model: "test-embedder", dimension: 384, embed: async () => vec });
  for (const d of HELD) emb.storeEmbedding(d.id, vec);
  sent.length = 0;
});
after(() => { delete process.env.CONCORD_CHAT_AGENT_ROUTE; brain.closeAllConnections?.(); brain.close(); });

const run = Date.now();
async function chat(prompt, tag) {
  const sessionId = `how-${tag}-${run}`;
  const ctx = { ...T.makeCtx(null), actor: { userId: "u-how", role: "member" } };
  const out = await T.runMacro("chat", "respond", { prompt, sessionId }, ctx);
  const row = ctx.db.prepare("SELECT content, meta_json FROM chat_messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1").get(sessionId);
  return { out, row, meta: JSON.parse(row.meta_json) };
}

test("a tool-loop reply is saved with its route, think level, knowledge and length", async () => {
  const ask = "Why does a greenhouse lose heat at night?";
  const { row, meta } = await chat(ask, "agent");
  const { think, ...rest } = meta.replyRecord;
  assert.deepEqual(rest, { agentRoute: "lookup", dtuCount: 3, consolidatedCount: 2, archivedCount: 0, strongMatch: true, replyLength: row.content.length });
  assert.equal(typeof think, "string");
  assert.equal(think, sent.at(-1).think, "the level that left the server");
  assert.ok(!JSON.stringify(meta.replyRecord).includes("greenhouse"));
  for (const k of ["llmUsed", "mode", "agentRoute", "toolCallCount", "sources", "toolCalls"]) assert.ok(k in meta, k);
});

test("a plain reply is saved with the same record, and no route", async () => {
  process.env.CONCORD_CHAT_AGENT_ROUTE = "0";
  const { row, meta } = await chat("Tell me how greenhouse heat escapes on cold nights", "plain");
  delete process.env.CONCORD_CHAT_AGENT_ROUTE;
  const r = meta.replyRecord;
  assert.equal(r.agentRoute, null);
  assert.equal(r.think, sent.at(-1).think);
  assert.ok(r.dtuCount >= 1);
  assert.ok(r.consolidatedCount >= 1);
  assert.equal(r.replyLength, row.content.length);
  assert.ok("toolCallCount" in meta && meta.llmUsed === true);
});

test("a reply no model wrote says so", async () => {
  const { meta } = await chat("what is 6 * 7", "math");
  assert.deepEqual(meta.replyRecord, { agentRoute: null, think: null, dtuCount: 0, consolidatedCount: 0, archivedCount: 0, strongMatch: false, replyLength: 2 });
});

test("a reply streamed live is saved with its record too", async () => {
  const { persistSocketChatTurn } = await import("../lib/chat/socket-session.js");
  const { db } = T.makeCtx(null);
  const id = `how-live-${run}`;
  assert.equal(persistSocketChatTurn(db, id, { ownerId: "u-how", userText: "hi", assistantText: "hello", meta: { replyRecord: { think: "low" } } }), true);
  const saved = JSON.parse(db.prepare("SELECT meta_json FROM chat_messages WHERE session_id = ? AND role = 'assistant'").get(id).meta_json);
  assert.deepEqual([saved.llmUsed, saved.mode, saved.replyRecord], [true, "ollama-stream", { think: "low" }]);
});

test("archived knowledge is counted, and one turn's level never reaches another", async () => {
  const { recordingReply, replyRecord, noteSentRequest } = await import("../lib/chat/reply-record.js");
  assert.equal(replyRecord({ reply: "", dtus: [{ tier: "mega", archived: true }, {}] }).archivedCount, 1);
  const turn = (think, wait) => recordingReply(async () => {
    noteSentRequest("conscious", JSON.stringify({ think }));
    noteSentRequest("utility", JSON.stringify({ think: "low" }));
    await new Promise((r) => { setTimeout(r, wait); });
    return replyRecord({ reply: "x" }).think;
  });
  assert.deepEqual(await Promise.all([turn("high", 20), turn("medium", 5)]), ["high", "medium"]);
  assert.equal(replyRecord({ reply: "x" }).think, null);
});
