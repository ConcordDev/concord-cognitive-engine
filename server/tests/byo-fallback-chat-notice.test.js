// The real ctx.llm.chat path in server.js: when a signed-in user's own key
// fails, the reply comes from Concord's free brain AND carries a byoFallback
// notice the chat can show, instead of silently answering. Boots server.js
// in-process; the network is a stub and the key is built at runtime.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/byo-fallback-chat-notice.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { load } from "./depth/_harness.js";
import { setKey, __setByoKeyValidatorForTests } from "../lib/byo-keys.js";

const USER = "byo-fallback-notice-user";
const KEY = ["sk", "fbn", "Qx8".repeat(10)].join("-");
const SERVER_JS = fileURLToPath(new URL("../server.js", import.meta.url));

describe("ctx.llm.chat: a failing BYO key is not silent", () => {
  let makeCtx; let db; let origFetch; const seen = [];

  before(async () => {
    const t = await load();
    makeCtx = t.makeCtx;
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
        return new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), { status: 401 });
      }
      if (u.includes("/api/chat")) {
        return new Response(JSON.stringify({ model: "free-brain", message: { role: "assistant", content: "free brain answer" }, done: true, prompt_eval_count: 3, eval_count: 4 }), { status: 200 });
      }
      return origFetch(url);
    };
  });

  after(() => {
    globalThis.fetch = origFetch;
    __setByoKeyValidatorForTests(null);
  });

  it("returns the free-brain answer with a byoFallback notice, labelled as the local brain", async () => {
    const ctx = makeCtx({ user: { id: USER, role: "member", brainMode: "high_power" }, headers: {}, get() { return ""; } });
    const r = await ctx.llm.chat({ messages: [{ role: "user", content: "hello" }] });
    assert.ok(seen.some((u) => u.includes("api.deepseek.com")), "the user's key was tried first");
    assert.equal(r.ok, true);
    assert.equal(r.content, "free brain answer");
    assert.equal(r.source, "ollama", "not labelled as the user's provider");
    assert.equal(r.byoFallback?.provider, "deepseek");
    assert.equal(r.byoFallback?.error, "deepseek_401");
    assert.match(r.byoFallback?.message || "", /DeepSeek key didn't work/);
    assert.ok(!JSON.stringify(r.byoFallback).includes(KEY), "the notice never carries the key");
  });

  it("chat.respond and the streaming path pass the notice to the client", () => {
    const src = readFileSync(SERVER_JS, "utf8");
    assert.match(src, /_byoFallback = r\.byoFallback \|\| null;/, "chat.respond reads it from ctx.llm.chat");
    assert.match(src, /ok: !_aiUnavailable, reply: finalReply,[^\n]*\n\s*\.\.\.\(_answerTag \|\| \{\}\),\n\s*\.\.\.\(_byoFallback \? \{ byoFallback: _byoFallback \} : \{\}\),/, "chat.respond returns it");
    assert.match(src, /byoFallbackNotice\(_streamByo\.byoFallback\)/, "the stream path builds it");
    assert.match(src, /\.\.\.\(streamResult\.byoFallback \? \{ byoFallback: streamResult\.byoFallback \} : \{\}\),\n\s*\}\);/, "chat:complete carries it");
  });
});
