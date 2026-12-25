// An answer from chat's tool loop is kept as knowledge, like any other chat
// answer; a failed one never is (PR-F7).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.NODE_ENV = "test";
process.env.CONCORD_NO_LISTEN = "true";
process.env.CONCORD_AI_INTENSITY = "normal";

const REASON = "because the outside dries first and pulls against the wet core, so the surface goes into tension and opens up.";
let reply;
const brain = http.createServer((req, res) => {
  req.on("data", () => {});
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.writeHead(404); return res.end("{}"); }
    if (reply() === null) { res.writeHead(500); return res.end("{}"); }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: { role: "assistant", content: reply() }, done: true, done_reason: "stop" }));
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
for (const k of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${k}_URL`] = `http://127.0.0.1:${brain.address().port}`;

const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
before(() => { T.BRAIN.conscious.enabled = true; });

const run = Date.now();
const USER = "u-tool-knowledge";
const chat = (prompt, sessionId) => T.runMacro("chat", "respond", { prompt, sessionId }, { ...T.makeCtx(null), actor: { userId: USER, role: "member" } });
const kept = (sessionId) => [...T.STATE.shadowDtus.values(), ...T.STATE.dtus.values()].filter((d) => d.machine?.sessionId === sessionId && ["chat_output", "chat_mega"].includes(d.machine.kind));

test("five tool-loop answers in one chat become DTUs and one MEGA, private to their owner", async () => {
  const id = `keep-${run}`;
  for (const x of ["concrete", "clay", "plaster", "mud", "paint"]) {
    reply = () => `${x} cracks ${REASON}`;
    const out = await chat(`Why does ${x} crack when it dries?`, id);
    assert.equal(out.route, "chat_agent");
    assert.match(out.reply, /the wet core/);
  }
  const all = kept(id);
  assert.equal(all.filter((d) => d.machine.kind === "chat_output").length, 5);
  const megas = all.filter((d) => d.id.startsWith(`mega_chat_${id}`));
  assert.equal(megas.length, 1);
  assert.equal(megas[0].lineage.parents.length, 5);
  for (const d of all) assert.deepEqual([d.ownerId, d.visibility], [USER, "private"], d.id);
});

test("a failed answer mints nothing", async () => {
  const id = `fail-${run}`;
  for (const [ask, says] of [
    ["Why does glass crack when it cools?", "I couldn't find anything about that, sorry about the trouble."],
    ["Why does ice crack in warm water?", null], // the model is down
  ]) {
    reply = () => says;
    await chat(ask, id);
  }
  assert.deepEqual(kept(id).map((d) => d.content), []);
});

test("a long chat keeps making knowledge after its 60-message window is full", async () => {
  const { enrichFromReply } = await import("../lib/conversation-enrichment.js");
  const S = { dtus: new Map(), shadowDtus: new Map() };
  const sess = { messages: [] };
  for (let i = 0; i < 40; i++) {
    sess.messages.push({ role: "user" }, { role: "assistant" });
    sess.messages.splice(0, Math.max(0, sess.messages.length - 60));
    enrichFromReply(S, sess, { sessionId: "long", response: `Answer ${i}: ${REASON}`, confidence: 0.8, userId: USER });
  }
  assert.equal(S.dtus.size - [...S.dtus.values()].filter((d) => d.tier === "mega").length, 40);
  assert.equal(S.shadowDtus.size, 0);
});

test("only the model's own answer counts as one", async () => {
  const { answerViaAgent } = await import("../lib/chat/agent-route.js");
  const ask = (route, prompt, answer) => answerViaAgent({ runMacro: async () => ({ ok: true, answer, toolCalls: [] }), ctx: { db: {}, actor: { userId: USER } }, prompt, route });
  assert.equal((await ask("general", "Why does concrete crack?", `It cracks ${REASON}`)).answered, true);
  const claimed = await ask("action", "book the studio for friday", "Your session is booked and saved.");
  assert.match(claimed.reply, /nothing was created or saved/);
  assert.equal(claimed.answered, false);
});
