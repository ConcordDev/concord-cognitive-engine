// The real chat paths in server.js: when the user's OWN limit (here their
// per-minute rate limit) stops a BYO call, chat says so and nothing else
// answers. Before: ctx.llm.chat fell through to Concord's free brain without a
// word, so the limit the user set was quietly ignored.
//
// Boots server.js in-process; the network is a stub and the key is built at
// runtime.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/byo-limit-no-fallback.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { load } from "./depth/_harness.js";
import { setKey, __setByoKeyValidatorForTests } from "../lib/byo-keys.js";
import { setRateLimit } from "../lib/byo-rate-limit.js";

const USER = "byo-limit-no-fallback-user";
const KEY = ["sk", "lnf", "Zq7".repeat(10)].join("-");

describe("a BYO call stopped by the user's own limit is not answered by another model", () => {
  let makeCtx; let runMacro; let db; let origFetch; const seen = [];
  const actor = () => makeCtx({ user: { id: USER, role: "member", brainMode: "high_power" }, headers: {}, get() { return ""; } });

  before(async () => {
    const t = await load();
    makeCtx = t.makeCtx;
    runMacro = t.runMacro;
    db = t.STATE.db;
    const cols = db.prepare("PRAGMA table_info(users)").all();
    const vals = { id: USER, brain_mode: "high_power" };
    for (const c of cols) {
      if (c.notnull && c.dflt_value == null && !(c.name in vals) && !c.pk) vals[c.name] = c.type.toUpperCase().includes("INT") ? 0 : `${USER}-${c.name}`;
    }
    const names = Object.keys(vals);
    db.prepare(`INSERT OR REPLACE INTO users (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...names.map((n) => vals[n]));
    __setByoKeyValidatorForTests(async () => ({ ok: true }));
    const saved = await setKey(db, USER, { slot: "conscious", provider: "deepseek", apiKey: KEY });
    assert.equal(saved.ok, true, `setKey: ${saved.reason || saved.error}`);
    origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      seen.push(u);
      if (u.includes("api.deepseek.com")) {
        return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "deepseek answer" } }], usage: { prompt_tokens: 3, completion_tokens: 4 } }), { status: 200 });
      }
      if (u.includes("/api/chat") || u.includes("/api/generate")) {
        return new Response(JSON.stringify({ model: "free-brain", message: { role: "assistant", content: "free brain answer" }, done: true }), { status: 200 });
      }
      return origFetch(url);
    };
  });

  after(() => {
    globalThis.fetch = origFetch;
    __setByoKeyValidatorForTests(null);
  });

  it("ctx.llm.chat returns the limit message and makes no model call", async () => {
    setRateLimit(USER, "conscious", 1);
    const first = await actor().llm.chat({ messages: [{ role: "user", content: "one" }] });
    assert.equal(first.ok, true, "the first call is within the limit");
    seen.length = 0;
    const r = await actor().llm.chat({ messages: [{ role: "user", content: "two" }] });
    assert.equal(r.ok, false);
    assert.equal(r.error, "rate_limited");
    assert.equal(r.byoLimit?.error, "rate_limited");
    assert.match(r.message, /over the 1 request a minute you set for your DeepSeek key/);
    assert.deepEqual(r.byoLimit.action, { label: "Change your limits", href: "/lenses/byo-keys" });
    assert.equal(seen.length, 0, `no model was called: ${seen.join(", ")}`);
    assert.ok(!JSON.stringify(r).includes(KEY), "the refusal never carries the key");
  });

  it("chat.respond shows the limit message as the reply and carries the notice", async () => {
    setRateLimit(USER, "conscious", 1);
    await actor().llm.chat({ messages: [{ role: "user", content: "use the token" }] });
    seen.length = 0;
    const ctx = actor();
    const r = await runMacro("chat", "respond", { sessionId: `s-${Date.now()}`, prompt: "Explain recursion in one line.", llm: true }, ctx);
    assert.equal(r.byoLimit?.error, "rate_limited", JSON.stringify(r).slice(0, 400));
    assert.match(String(r.reply), /over the 1 request a minute you set for your DeepSeek key/);
    // Only the answering brains count: the conscious brain (the free-brain
    // fallback) and the user's own provider. chat.respond's background
    // pipeline may still use the subconscious brain; that is not an answer.
    const answered = seen.filter((u) => /\/\/ollama-conscious[:/]/.test(u) || u.includes("api.deepseek.com"));
    assert.deepEqual(answered, [], "no model answered in its place");
  });
});
