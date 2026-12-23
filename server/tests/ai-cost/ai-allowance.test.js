// The daily AI allowance and "use my own key", exercised where they live: the
// one checkpoint every model request passes through. The model host is a stub
// that answers like the real one, and it records what reached it.
import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

import { up as up170 } from "../../migrations/170_byo_brain_overrides.js";
import { up as up397 } from "../../migrations/397_brain_mode.js";
import { up as up525 } from "../../migrations/525_ai_cost_controls.js";
import { up as up544 } from "../../migrations/544_own_key_mode.js";
import { installOllamaRequestGuard, slotForRequest } from "../../lib/ollama-request-guard.js";
import { configureAiAllowance, aiAllowanceFor, aiAllowanceUsage, reserveAiCall, estimateTokens } from "../../lib/ai-allowance.js";
import { runAsAiCaller, aiCallerMiddleware, currentAiCaller, REQUEST_GRACE_MS } from "../../lib/ai-caller.js";
import { setOwnKeyMode, chatFromModelRequest } from "../../lib/own-key.js";
import { brainChat } from "../../lib/byo-router.js";
import { admitFreeBrainCall } from "../../lib/free-brain-budget.js";
import { BRAIN_CONFIG } from "../../lib/brain-config.js";
import { createLLMQueue } from "../../lib/llm-queue.js";
import { scanMessagesForLeaks } from "../../lib/outbound-content-guard.js";
import { setSetting } from "../../lib/ai-cost-settings.js";
import { registerBrainModeRoutes } from "../../routes/brain-mode.js";
import registerAiCostActions from "../../domains/ai-cost.js";

const HOST = BRAIN_CONFIG.conscious.url;
const BRAINS = {
  conscious: { url: HOST, model: "big", contextWindow: 8192 },
  utility: { url: HOST, model: "small", contextWindow: 8192 },
  multimodal: { url: HOST, model: "eyes", contextWindow: 8192 },
};
const realFetch = globalThis.fetch;
const lens = new Map();
registerAiCostActions((d, n, fn) => lens.set(`${d}.${n}`, fn));
let db; let sent; let reply; let ownReply;

const today = () => new Date().toISOString().slice(0, 10);
const used = (key) => db.prepare("SELECT tokens FROM ai_usage_daily WHERE scope='ai_allowance' AND subject=? AND day=?").get(key, today())?.tokens ?? 0;
const as = (userId, fn) => runAsAiCaller({ userId, feature: "test" }, fn);
const call = (body = {}, p = "/api/chat") => fetch(`${HOST}${p}`, { method: "POST", body: JSON.stringify({ model: "big", stream: false, messages: [{ role: "user", content: "hi" }], options: { num_predict: 100 }, ...body }) });
const toHost = () => sent.filter((s) => s.url.startsWith(HOST));
const set = (key, v) => assert.equal(setSetting(db, `ai_allowance.${key}`, v).ok, true);
function addKey(userId, slot = "conscious", provider = "openai") {
  // key-optional custom endpoints aside, the stubbed decrypt path needs a real row
  db.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key) VALUES (?, ?, ?, 'their-model', X'00')").run(userId, slot, provider);
}

before(() => {
  globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), body: init.body });
    return String(url).startsWith(HOST) ? reply(init) : ownReply(init);
  };
  installOllamaRequestGuard(BRAINS, {});
});
beforeEach(() => {
  db = new Database(":memory:");
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, role TEXT, created_at TEXT); CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT)");
  up170(db); up397(db); up525(db); up544(db);
  const add = db.prepare("INSERT INTO users (id, username, role, created_at) VALUES (?, ?, ?, ?)");
  add.run("alice", "alice", "member", "2026-01-01T00:00:00Z");
  add.run("bob", "bob", "member", "2026-01-01T00:00:00Z");
  add.run("boss", "boss", "owner", "2026-01-01T00:00:00Z");
  add.run("fresh", "fresh", "member", new Date().toISOString());
  configureAiAllowance({ db });
  sent = [];
  reply = () => new Response(JSON.stringify({ message: { content: "hello" }, prompt_eval_count: 60, eval_count: 40 }));
  ownReply = () => new Response("{}", { status: 401 });
});
after(() => { globalThis.fetch = realFetch; configureAiAllowance({}); });

describe("the daily AI allowance", () => {
  it("settles to the tokens the model really used, for the person and the site", async () => {
    await as("alice", async () => (await call()).json());
    assert.equal(used("alice"), 100);
    assert.equal(used("*people"), 100);
    assert.equal(used("*background"), 0);
  });

  it("settles a streamed answer, and hands it on unchanged", async () => {
    const lines = ['{"message":{"content":"he"}}\n', '{"message":{"content":"y"},"done":true,"prompt_eval_count":30,"eval_count":12}\n'];
    reply = () => new Response(new ReadableStream({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(l)); c.close(); } }));
    assert.equal(await as("alice", async () => (await call({ stream: true })).text()), lines.join(""));
    assert.equal(used("alice"), 42);
  });

  it("stopping an answer half-way is still paid for", async () => {
    reply = () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(400)); } }));
    await as("alice", async () => { const r = (await call()).body.getReader(); await r.read(); await r.cancel(); });
    assert.ok(used("alice") >= 100, String(used("alice")));
  });

  it("when it runs out: nothing is sent, the message says the rest still works, others are unaffected", async () => {
    set("person_daily_tokens", 50);
    await as("alice", async () => (await call()).json());
    const before = toHost().length;
    const r = await as("alice", () => call());
    assert.equal(r.status, 429);
    const j = await r.json();
    assert.equal(j.error, "ai_allowance_person");
    assert.match(j.message, /every app is yours to use without AI/);
    assert.match(j.message, /creativity is still in your hands/);
    assert.match(j.message, /resets at 00:00 UTC/);
    assert.equal(toHost().length, before);
    assert.equal((await as("bob", () => call())).status, 200);
  });

  it("chat explains it before calling, in place of a generic failure", () => {
    set("person_daily_tokens", 0);
    const g = admitFreeBrainCall(db, { userId: "alice" });
    assert.equal(g.error, "free_brain_ai_allowance_person");
    assert.match(g.message, /without AI/);
  });

  it("many calls at once cannot slip past a shared ceiling", async () => {
    set("people_daily_tokens", 350); // each holds ~101
    const got = await Promise.all(Array.from({ length: 8 }, (_, i) => as(i % 2 ? "alice" : "bob", () => call())));
    assert.equal(got.filter((r) => r.status === 200).length, 3);
  });

  it("background work has its own pool and cannot use up the people's, or the reverse", async () => {
    set("background_daily_tokens", Math.ceil((150 * 24) / (new Date().getUTCHours() + 1))); // 150 released by now
    assert.equal((await call()).status, 200); // no caller
    assert.equal((await (await as("citizen_7", () => call())).json()).error, "ai_allowance_background"); // not an account
    assert.equal(used("*people"), 0);
    assert.equal((await as("alice", () => call())).status, 200);
    set("people_daily_tokens", 0); set("background_daily_tokens", 100_000);
    assert.equal((await call()).status, 200);
  });

  it("background work gets its share hour by hour, so it is not all gone just after midnight", () => {
    set("background_daily_tokens", 2400); // 100 an hour
    const at = (h, m = 0) => reserveAiCall({ slot: "conscious", estimate: 90, ts: Date.UTC(2027, 0, 5, h, m) });
    assert.equal(at(0).ok, true);
    const refused = at(0, 45);
    assert.equal(refused.error, "ai_allowance_background");
    assert.equal(refused.retryAfterMs, 15 * 60_000);
    assert.equal(at(1).ok, true);
    assert.equal(at(1).ok, false);
    let ran = 0; // hours it did not use carry over
    while (at(23).ok) ran += 1;
    assert.equal(2 + ran, 26);
  });

  it("signed-out visitors, new accounts and owners each have their own limit", async () => {
    set("signed_out_daily_tokens", 0);
    assert.equal((await (await as("anon", () => call())).json()).error, "ai_allowance_signed_out");
    set("new_accounts_daily_tokens", 0);
    assert.equal((await (await as("fresh", () => call())).json()).error, "ai_allowance_site");
    assert.equal((await as("alice", () => call())).status, 200);
    set("person_daily_tokens", 0);
    assert.equal((await as("boss", () => call())).status, 200);
  });

  it("limits a burst per minute", async () => {
    set("person_calls_per_minute", 2);
    const got = [];
    for (let i = 0; i < 3; i++) got.push(reserveAiCall({ caller: { userId: "alice" }, estimate: 1, ts: Date.UTC(2027, 0, 1, 0, 0, i) }).ok);
    assert.deepEqual(got, [true, true, false]);
    assert.equal(reserveAiCall({ caller: { userId: "alice" }, estimate: 1, ts: Date.UTC(2027, 0, 1, 0, 1, 0) }).ok, true);
  });

  it("lighter brains count for less, and failed connections for nothing", async () => {
    await as("alice", async () => (await call({ model: "small" })).json());
    assert.equal(used("alice"), 25);
    reply = () => { throw new TypeError("refused"); };
    await assert.rejects(as("alice", () => call()));
    reply = () => new Response("x", { status: 500 });
    await as("alice", () => call());
    assert.equal(used("alice"), 25);
  });

  it("covers prompt-style calls; loading a model and embeddings are free", async () => {
    await as("alice", async () => (await call({ messages: undefined, prompt: "hi" }, "/api/generate")).json());
    assert.equal(used("alice"), 100);
    await as("alice", () => call({ messages: undefined, keep_alive: -1 }, "/api/generate"));
    await as("alice", () => call({ input: "hi" }, "/api/embed"));
    assert.equal(used("alice"), 100);
  });

  it("refuses when it cannot count, rather than giving it away", async () => {
    db.exec("DROP TABLE ai_usage_daily");
    assert.equal((await (await as("alice", () => call())).json()).error, "ai_allowance_unavailable");
    assert.equal(sent.length, 0);
  });

  it("a process with only a path (worker, read replica) counts in the same place", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "allow-"));
    try {
      const file = path.join(dir, "c.db");
      const disk = new Database(file);
      disk.exec("CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT, created_at TEXT); INSERT INTO users VALUES ('alice','member','2026-01-01T00:00:00Z')");
      disk.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, title TEXT, content TEXT)");
      up525(disk);
      configureAiAllowance({ dbPath: file });
      await as("alice", async () => (await call()).json());
      assert.equal(disk.prepare("SELECT tokens FROM ai_usage_daily WHERE scope='ai_allowance' AND subject='alice'").get().tokens, 100);
      disk.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("pictures and long answers are estimated, capped at a fair-sized answer", () => {
    assert.equal(estimateTokens({ messages: [{ content: "x".repeat(400), images: ["b"] }], options: { num_predict: 9000 } }), 100 + 1500 + 2000);
  });
});

describe("who a call is for", () => {
  it("a request belongs to whoever is signed in on it, even through the shared queue, and nested system work cannot move the cost", async () => {
    const q = createLLMQueue({ concurrency: 1 });
    const http = (user) => new Promise((resolve) => {
      const req = {};
      aiCallerMiddleware(req, { on() {} }, () => {
        req.user = { id: user }; // auth runs after
        resolve(q.enqueue(() => as("system", async () => (await call()).json())));
      });
    });
    await Promise.all([http("alice"), http("bob"), http("alice")]);
    assert.equal(used("alice"), 200);
    assert.equal(used("bob"), 100);
  });

  it("a timer left behind by a finished request stops naming that person", () => {
    let close; let seen;
    aiCallerMiddleware({ user: { id: "alice" } }, { on: (_e, f) => { close = f; } }, () => {
      close();
      seen = [currentAiCaller()?.userId, currentAiCaller(Date.now() + REQUEST_GRACE_MS + 1000)];
    });
    assert.deepEqual(seen, ["alice", null]);
  });

  it("matches a request to its brain", () => {
    assert.equal(slotForRequest(BRAINS, HOST, "eyes"), "vision");
    assert.equal(slotForRequest(BRAINS, HOST, "small"), "utility");
    assert.equal(slotForRequest(BRAINS, HOST, "unknown"), "conscious");
  });
});

describe("use my own key", () => {
  it("is off until switched on, for every account, High Power or not", async () => {
    addKey("alice");
    assert.equal((await as("alice", () => call())).status, 200);
    assert.equal(sent.some((s) => !s.url.startsWith(HOST)), false);
    assert.equal(setOwnKeyMode(db, "alice", "sometimes").ok, false);
    assert.equal(setOwnKeyMode(db, "alice", "stop").ok, true);
  });

  it("'stop': a failing key ends the call with the reason; Concord's AI is not used", async () => {
    addKey("alice"); setOwnKeyMode(db, "alice", "stop");
    const r = await as("alice", () => call());
    assert.equal(r.status, 429);
    assert.match((await r.json()).message, /No other AI answered/);
    const direct = await brainChat({ db, userId: "alice", slot: "conscious", messages: [{ role: "user", content: "hi" }] });
    assert.equal(direct.ok, false);
    assert.equal(direct.limitNotice.action.href, "/lenses/byo-keys");
    assert.equal(toHost().length, 0);
  });

  it("'allowance': a failing key falls back once to Concord's AI, counted", async () => {
    addKey("alice"); setOwnKeyMode(db, "alice", "allowance");
    const r = await as("alice", () => call());
    assert.equal(r.status, 200);
    assert.equal((await r.json()).message.content, "hello");
    assert.equal(toHost().length, 1);
    assert.ok(used("alice") > 0);
  });

  it("a working key answers everything on that brain, pictures included, and spends none of the free AI", async () => {
    process.env.JWT_SECRET ||= "ai-allowance-test-secret-0123456789abcdef";
    const { encryptKey } = await import("../../lib/byo-crypto.js");
    setOwnKeyMode(db, "alice", "stop");
    for (const slot of ["conscious", "vision"]) {
      db.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key) VALUES ('alice', ?, 'anthropic', 'their-model', ?)").run(slot, await encryptKey("alice", "sk-ant-test"));
    }
    ownReply = () => new Response(JSON.stringify({ content: [{ type: "text", text: "from my key" }], usage: { input_tokens: 5, output_tokens: 3 } }));
    const streamed = await as("alice", async () => (await call({ stream: true })).text());
    assert.equal(JSON.parse(streamed).message.content, "from my key");
    assert.equal(JSON.parse(streamed).done, true);
    const seen = await as("alice", async () => (await call({ model: "eyes", messages: [{ role: "user", content: "what is this", images: ["iVBORx"] }] })).json());
    assert.equal(seen.message.content, "from my key");
    assert.deepEqual(JSON.parse(sent.at(-1).body).messages[0].content[1].source, { type: "base64", media_type: "image/png", data: "iVBORx" });
    assert.equal(toHost().length, 0);
    assert.equal(used("alice"), 0);
  });

  it("another brain's calls still use Concord when there is no key for it", async () => {
    addKey("alice"); setOwnKeyMode(db, "alice", "stop");
    assert.equal((await as("alice", () => call({ model: "small" }))).status, 200);
  });

  it("their key keeps working after the free allowance is gone", () => {
    set("person_daily_tokens", 0);
    addKey("alice"); setOwnKeyMode(db, "alice", "stop");
    assert.equal(admitFreeBrainCall(db, { userId: "alice" }).ok, true);
    assert.equal(admitFreeBrainCall(db, { userId: "bob" }).ok, false);
  });

  it("carries pictures, tool turns and JSON requests over to the provider", () => {
    const { messages, opts } = chatFromModelRequest({
      messages: [{ role: "assistant", content: "", tool_calls: [{ function: { name: "f", arguments: { a: 1 } } }] }, { role: "tool", tool_name: "f", content: "42" }, { role: "user", content: "see", images: ["iVBORx"] }],
      format: "json", tools: [{ type: "function", function: { name: "f", parameters: {} } }], options: { num_predict: 7 },
    }, "anthropic");
    assert.match(messages[0].content, /one JSON value/);
    assert.equal(messages[1].content, '[called f({"a":1})]');
    assert.equal(messages[2].role, "user");
    assert.equal(messages[3].content[1].image_url.url, "data:image/png;base64,iVBORx");
    assert.deepEqual(opts, { maxTokens: 7, tools: [{ name: "f", description: "", input_schema: {} }] });
  });

  it("the secret check still reads text sent next to a picture", () => {
    assert.equal(scanMessagesForLeaks([{ role: "user", content: [{ type: "text", text: "AKIAQWERTYUIOPASDFGH" }] }]).blocked, scanMessagesForLeaks([{ role: "user", content: "AKIAQWERTYUIOPASDFGH" }]).blocked);
    assert.equal(scanMessagesForLeaks([{ role: "user", content: "AKIAQWERTYUIOPASDFGH" }]).blocked, true);
  });
});

describe("what people and admins see", () => {
  it("a person sees only their own share left; the usage view is admin-only", async () => {
    set("person_daily_tokens", 200);
    await as("alice", async () => (await call()).json());
    assert.equal(aiAllowanceFor(db, "alice").percentLeft, 50);
    let route;
    registerBrainModeRoutes({ get(p, ...h) { if (p === "/api/ai-allowance") route = h.at(-1); }, post() {} }, { db, requireAuth() {} });
    const ask = (user) => { const out = { code: 200 }; const res = { status(c) { out.code = c; return res; }, json(b) { out.body = b; } }; route({ user }, res); return out; };
    assert.deepEqual(Object.keys(ask({ id: "alice" }).body).sort(), ["message", "ok", "out", "percentLeft", "resetsAt", "usingOwnKey"]);
    assert.equal(ask(null).code, 401);
    assert.equal((await lens.get("ai_cost.allowance_usage")({ db, actor: { userId: "alice", role: "member" } })).error, "admin_only");
    const u = aiAllowanceUsage(db);
    assert.deepEqual(u.people, [{ username: "alice", calls: 1, tokens: 100, refused: 0 }]);
    assert.equal(u.features[0].feature, "test");
    assert.equal(u.pools.people.tokens, 100);
  });
});
