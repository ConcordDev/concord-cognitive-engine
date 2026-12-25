// A question that needs several sources gets a bounded research pass inside the
// turn, and a long turn keeps reporting progress (PR-F9). Real server, real chat
// stream; the model host, the search results and the web pages are stand-ins.
import { describe, test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

const HARD = "What caused the 2008 financial crisis, how did the US government respond, and what changed in banking rules afterwards?";
const EASY = "What is the capital of France?";
const ANSWER = "Bad mortgages caused it [Crisis history](https://history.example/crisis), and banks now hold more capital.";
const sent = [];
let delayMs = 0;
const brain = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.statusCode = 404; return res.end("{}"); }
    const body = JSON.parse(raw);
    sent.push(body);
    return setTimeout(() => res.end(`${JSON.stringify({ model: body.model, message: { role: "assistant", content: ANSWER }, done: true, done_reason: "stop" })}\n`), delayMs);
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
const url = `http://127.0.0.1:${brain.address().port}`;
const PORT = 17900 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-research-"));
Object.assign(process.env, {
  NODE_ENV: "test", CONCORD_FORCE_LISTEN: "true", PORT: String(PORT), CONCORD_AI_INTENSITY: "normal", CONCORD_CHAT_HUMANIZE: "0",
  DATA_DIR: dir, DB_PATH: path.join(dir, "t.db"), CONCORD_RATE_LIMIT_BYPASS: "1", CONCORD_LOAD_SHED_ENABLED: "0",
  BRAIN_CONSCIOUS_URL: url, BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_REPAIR_URL: url,
});
delete process.env.CONCORD_NO_LISTEN;
delete process.env.CONCORD_CHAT_STREAM_BUDGET_MS;
const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
const { setSetting } = await import("../lib/ai-cost-settings.js");
const { getBrowserEngine } = await import("../lib/browser-engine.js");

const searched = [];
const opened = [];
const SITES = ["history", "treasury", "banking"];
let token;
before(async () => {
  T.BRAIN.conscious.enabled = true;
  T.MACROS.get("expert_mode").get("web_search").fn = async (_ctx, { query }) => {
    const site = SITES[searched.push(query) - 1] || "extra";
    return { ok: true, query, results: [{ title: `${site} page`, url: `https://${site}.example/crisis`, snippet: "The 2008 financial crisis and banking rules." }] };
  };
  getBrowserEngine().fetchRenderedPage = async (page) => {
    opened.push(page);
    return { ok: true, title: `Title of ${new URL(page).hostname}`, text: `Evidence from ${page}. `.repeat(20) };
  };
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* booting */ }
    assert.ok(i < 100, "server did not start");
    await new Promise((r) => { setTimeout(r, 300); });
  }
  const j = await (await fetch(`${BASE}/api/auth/register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "researcher", email: "researcher@example.test", password: "Research_Pass_12345!", dateOfBirth: "1990-01-01" }),
  })).json();
  assert.ok(j.token, JSON.stringify(j));
  token = j.token;
  setSetting(T.makeCtx(null).db, "ai_allowance.person_calls_per_minute", 1000);
});
beforeEach(() => { sent.length = 0; searched.length = 0; opened.length = 0; delayMs = 0; });
after(() => { brain.closeAllConnections?.(); brain.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function ask(message, sessionId = `research-${++n}`) {
  const res = await fetch(`${BASE}/api/chat/stream`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message, sessionId }),
  });
  const events = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  return { out: events.at(-1).out, progress: events.map((e) => e.progress).filter(Boolean), sessionId };
}

describe("research inside the chat turn", { concurrency: 1 }, () => {
  test("a question with several parts is searched from several sides, read, and answered with sources", async () => {
    const { out, progress } = await ask(HARD);
    assert.equal(searched.length, 3, JSON.stringify(searched));
    assert.equal(new Set(searched).size, 3);
    assert.ok(searched.slice(1).every((q) => /2008/.test(q)), `later parts keep the subject: ${JSON.stringify(searched)}`);
    assert.equal(opened.length, 2);
    assert.match(out.reply, /https:\/\/history\.example\/crisis/);
    assert.deepEqual(out.sources.slice(0, 2).map((s) => s.url).sort(), [...opened].sort(), "pages that were read come first");
    // The model wrote from the evidence, not from memory.
    const asked = sent.find((b) => b.messages.at(-1).content === HARD);
    assert.match(JSON.stringify(asked.messages), /Evidence from https:\/\/history\.example\/crisis/);
    const steps = progress.map((p) => p.label);
    assert.ok(steps.includes("Searching the web") && steps.includes("Reading the page"), JSON.stringify(steps));
  });

  test("a simple question gets no research pass", async () => {
    await ask(EASY);
    assert.deepEqual([searched, opened], [[], []]);
  });

  test("a turn that thinks for a long time keeps saying so, with the real time", async () => {
    delayMs = 11_000;
    const { progress } = await ask("What is the capital of Portugal?");
    const still = progress.filter((p) => p.stage === "working");
    assert.ok(still.length >= 1, JSON.stringify(progress));
    assert.ok(still[0].elapsedMs >= 9_900 && still[0].elapsedMs < 11_500, String(still[0].elapsedMs));
    assert.match(still[0].label, /10 seconds so far/);
  });

  test("when it won't fit the turn, the background job is offered, and yes starts it", async () => {
    const { answerViaAgent } = await import("../lib/chat/agent-route.js");
    const db = T.makeCtx(null).db;
    const { id } = db.prepare("SELECT id FROM users WHERE username = 'researcher'").get();
    const ctx = { db, actor: { userId: id, role: "member" } };
    const runMacro = async (domain) => (domain === "chat_agent" ? { ok: true, answer: "Here is the short version.", toolCalls: [] } : { ok: false });
    const short = await answerViaAgent({ runMacro, ctx, prompt: HARD, route: "lookup", deadlineMs: Date.now() + 45_000, chatTransport: "json" });
    assert.match(short.reply, /^Here is the short version\./);
    assert.match(short.reply, /Want me to keep working on it in the background/);
    assert.equal(searched.length, 0);
    const yes = await answerViaAgent({ runMacro, ctx, prompt: "yes", route: "continue", history: [{ role: "user", content: HARD }, { role: "assistant", content: short.reply }] });
    const job = db.prepare("SELECT goal, meta_json FROM agent_marathon_sessions WHERE id = ?").get(yes.toolCalls[0].jobId);
    assert.deepEqual([yes.toolCalls[0].tool, job.goal, JSON.parse(job.meta_json).mode], ["start_long_task", HARD, "research"]);
  });

  test("the stream's total limit is a setting, and the browser is told the same number", async () => {
    const { chatGenerationBudget } = await import("../lib/chat/gen-budget.js");
    const cap = () => chatGenerationBudget({ transport: "sse" }).capMs;
    const told = async () => (await (await fetch(`${BASE}/api/config/client`, { headers: { Authorization: `Bearer ${token}` } })).json()).config.chat?.streamTotalMs;
    assert.deepEqual([cap(), await told()], [120_000, 120_000]);
    process.env.CONCORD_CHAT_STREAM_BUDGET_MS = "240000";
    assert.deepEqual([cap(), await told()], [240_000, 240_000]);
    process.env.CONCORD_CHAT_STREAM_BUDGET_MS = "5";
    assert.deepEqual([cap(), await told()], [120_000, 120_000]);
    delete process.env.CONCORD_CHAT_STREAM_BUDGET_MS;
  });
});
