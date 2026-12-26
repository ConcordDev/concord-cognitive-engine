// A real chat question is reasoned about at CONCORD_CHAT_THINK (medium), a
// greeting and background work at low, and reasoning never reaches the reply (PR-F1).
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

const MODEL = "kimi-k3.1-pro:cloud";
const QUESTION = "Why does concrete crack as it cures, and what should I change on a big slab?";
const hits = [];
let reply = "Shrinkage. Use control joints.";
const brain = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    if (req.url === "/api/chat") hits.push(body);
    const message = { role: "assistant", content: reply, thinking: "SECRET REASONING" };
    if (body.stream) {
      res.write(`${JSON.stringify({ message: { thinking: "SECRET REASONING" } })}\n`);
      for (const part of reply.match(/[\s\S]{1,4}/g)) res.write(`${JSON.stringify({ message: { content: part } })}\n`);
      return res.end(`${JSON.stringify({ done: true, done_reason: "stop" })}\n`);
    }
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ model: body.model, message, done: true, done_reason: "stop" }));
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
const url = `http://127.0.0.1:${brain.address().port}`;
delete process.env.CONCORD_CHAT_THINK;
delete process.env.CONCORD_GPT_OSS_THINK;
Object.assign(process.env, {
  CONCORD_NO_LISTEN: "true", CONCORD_AI_INTENSITY: "normal",
  BRAIN_CONSCIOUS_URL: url, BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_REPAIR_URL: url,
  BRAIN_CONSCIOUS_MODEL: MODEL, BRAIN_SUBCONSCIOUS_MODEL: "gpt-oss:20b",
});
const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
const { ollamaChat } = await import("../lib/inference/ollama-client.js");
const { runAgentLoop } = await import("../lib/chat-agent.js");
const { readOllamaChatStream } = await import("../lib/chat/progress.js");

before(() => { T.BRAIN.conscious.enabled = true; });
beforeEach(() => { hits.length = 0; reply = "Shrinkage. Use control joints."; delete process.env.CONCORD_CHAT_THINK; });
after(() => { brain.closeAllConnections?.(); brain.close(); });

let chats = 0;
const chat = async (prompt) => {
  const out = await T.runMacro("chat", "respond", { prompt, sessionId: `s-${++chats}` }, T.makeCtx(null));
  return { out, sent: hits.filter((h) => h.model === MODEL) };
};
const levels = (sent) => [...new Set(sent.map((h) => h.think))];
const loop = (message, opts) => runAgentLoop({ db: T.db, userId: "u1", message, runMacro: async () => ({ ok: false }), lensActions: new Map(), opts });

test("a real question is sent with think medium, and the setting changes it", async () => {
  const { sent, out } = await chat(QUESTION);
  assert.ok(sent.length > 0);
  assert.deepEqual(levels(sent), ["medium"]);
  assert.ok(!JSON.stringify(out.reply).includes("SECRET"));
  hits.length = 0;
  process.env.CONCORD_CHAT_THINK = "high";
  assert.deepEqual(levels((await chat(QUESTION)).sent), ["high"]);
});

test("a greeting stays low", async () => {
  process.env.CONCORD_CHAT_THINK = "high";
  assert.deepEqual(levels((await chat("hey")).sent), ["low"]);
});

test("the tool loop asks at the chat level for a person, and at the background level for a job", async () => {
  await loop(QUESTION, { surface: "chat" });
  assert.deepEqual(levels(hits), ["medium"]);
  hits.length = 0;
  await loop(QUESTION, {});
  assert.deepEqual(levels(hits), ["low"]);
});

test("background and utility calls still get low", async () => {
  await ollamaChat("subconscious", [{ role: "user", content: QUESTION }], {});
  await T.makeCtx(null).llm.chat({ slot: "conscious", messages: [{ role: "user", content: QUESTION }] });
  assert.deepEqual(levels(hits), ["low"]);
});

test("a model without levels is never sent one", async () => {
  await ollamaChat("conscious", [{ role: "user", content: "x" }], { model: "qwen2.5:7b", think: "medium" });
  assert.equal(hits[0].think, false);
});

test("reasoning written into the text is dropped from the reply and from the stream", async () => {
  reply = "<think>SECRET plan</think>\n\nUse control joints.";
  const r = await ollamaChat("conscious", [{ role: "user", content: "x" }], {});
  assert.equal(r.text, "Use control joints.");
  const seen = [];
  const res = await fetch(`${url}/api/chat`, { method: "POST", body: JSON.stringify({ stream: true }) });
  const j = await readOllamaChatStream(res, (t) => seen.push(t));
  assert.equal(seen.join(""), "Use control joints.");
  assert.equal(j.message.content, "Use control joints.");
  reply = "The <think> tag opens a block.";
  assert.equal((await ollamaChat("conscious", [{ role: "user", content: "x" }], {})).text, reply);
});
