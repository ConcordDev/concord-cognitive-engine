// Every substantive chat route is given Concord's own knowledge, a greeting is
// not, and a reply lists the DTUs it used (PR-F3).
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

const sent = [];
let reply = "";
const brain = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.statusCode = 404; return res.end("{}"); } // a chat brain, not an embedding service
    sent.push(raw);
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ message: { role: "assistant", content: reply }, done: true, done_reason: "stop" }));
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
const url = `http://127.0.0.1:${brain.address().port}`;
Object.assign(process.env, {
  CONCORD_NO_LISTEN: "true", CONCORD_AI_INTENSITY: "normal", CONCORD_CHAT_HUMANIZE: "0",
  BRAIN_CONSCIOUS_URL: url, BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_REPAIR_URL: url,
});
const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
const emb = await import("../embeddings.js");
const { chatAgentRoute, routeHint } = await import("../lib/chat/agent-route.js");

const vec = new Float32Array(384); vec[7] = 1;
let embedder = async () => vec;
const mega = { id: "mega_greenhouse_1", title: "Greenhouse night heat loss", tier: "mega", scope: "global", visibility: "public", status: "active", source: "user", tags: [], cretiHuman: "Most heat leaves through the glazing after sunset; a thermal curtain halves it.", human: { summary: "" }, core: {}, meta: {} };
const ASKS = {
  general: "Build me a checklist for running a greenhouse through winter nights",
  think: "Should I buy a thermal curtain or a bigger heater for my greenhouse?",
};

before(() => {
  T.BRAIN.conscious.enabled = true;
  T.STATE.dtus.set(mega.id, mega);
});
beforeEach(() => {
  // The server registers its own embedder a moment after boot; the last one wins.
  emb.setLocalEmbedder({ model: "test-embedder", dimension: 384, embed: (t) => embedder(t) });
  emb.storeEmbedding(mega.id, vec);
  sent.length = 0; embedder = async () => vec; reply = "Start with the glazing.";
});
after(() => { brain.closeAllConnections?.(); brain.close(); });

let n = 0;
const chat = (prompt) => T.runMacro("chat", "respond", { prompt, sessionId: `k-${++n}` }, { ...T.makeCtx(null), actor: { userId: "u-knowledge", role: "member" } });
const wasGiven = () => sent.some((b) => b.includes("CONCORD KNOWLEDGE (") && b.includes(mega.id));

for (const [route, ask] of Object.entries(ASKS)) {
  test(`a ${route} question gets the CONCORD KNOWLEDGE note`, async () => {
    assert.equal(chatAgentRoute(ask), route);
    const out = await chat(ask);
    assert.equal(out.ok, true);
    assert.ok(wasGiven());
  });
}

test("a greeting is not looked up", async () => {
  await chat("hey");
  assert.equal(chatAgentRoute("hey"), null);
  assert.ok(!sent.some((b) => b.includes("CONCORD KNOWLEDGE (")));
});

test("a reply that uses the MEGA lists it in sources, and one that ignores it does not", async () => {
  reply = "From Greenhouse night heat loss: fit a thermal curtain first.";
  const used = await chat(ASKS.think);
  assert.deepEqual(used.sources.map((s) => [s.type, s.id, s.url]), [["dtu", mega.id, `/lenses/dtus?card=${mega.id}`]]);
  reply = "Buy the curtain.";
  assert.deepEqual((await chat(ASKS.think)).sources, []);
});

test("a failed lookup never blocks the reply", async () => {
  embedder = async () => { throw new Error("down"); };
  const out = await chat(ASKS.think);
  assert.equal(out.ok, true);
  assert.equal(out.reply, "Start with the glazing.");
});

test("the model is told to search Concord before answering from memory", () => {
  for (const r of ["general", "think"]) assert.match(routeHint(r), /dtu_search/);
});
