// A short-reply preset may cut the DTUs chat works from only when its prompt is
// the one the model gets, and a real question never gets one (PR-F5).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.NODE_ENV = "test";
process.env.CONCORD_NO_LISTEN = "true";
process.env.CONCORD_AI_INTENSITY = "normal";
process.env.CONCORD_CHAT_AGENT_ROUTE = "0"; // the plain chat path

const sent = [];
const brain = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.writeHead(404); return res.end("{}"); }
    sent.push(JSON.parse(body).messages.map((m) => m.content).join("\n"));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: { role: "assistant", content: "Here is how it goes." }, done: true, done_reason: "stop" }));
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
for (const k of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${k}_URL`] = `http://127.0.0.1:${brain.address().port}`;

const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
const { runContextHarvest } = await import("../lib/chat-context-pipeline.js");
const { DHTP_PRESETS } = await import("../lib/dhtp-presets.js");
const dhtp = await import("../lib/dhtp.js");

const SUMMARIZE = DHTP_PRESETS.find((p) => p.id === "summarize").template;
const dtus = Array.from({ length: 10 }, (_, i) => ({
  id: `dtu_kiln_${i}`, title: `Kiln glazing note ${i}`, tier: "regular", scope: "global", visibility: "public", tags: ["kiln", "glazing"],
  human: { summary: `Glaze ${i} matures as the kiln soaks at cone ${i}.` }, core: { claims: [`Glazing step ${i} happens in the kiln.`] },
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
}));
before(() => {
  T.BRAIN.conscious.enabled = true;
  for (const d of dtus) T.STATE.dtus.set(d.id, d);
});

let n = 0;
const run = Date.now(); // sessions outlive a run, and a repeated message is not sent twice
const chat = async (prompt) => {
  sent.length = 0;
  const out = await T.runMacro("chat", "respond", { prompt, sessionId: `p-${run}-${++n}` }, { ...T.makeCtx(null), actor: { userId: "u-preset", role: "member" } });
  assert.equal(out.ok, true);
  assert.ok(sent.length, "the model was called");
  return { text: sent[0], kiln: dtus.filter((d) => sent[0].includes(d.title)).length };
};
const harvested = (prompt, opts = {}) => runContextHarvest(T.STATE, { sessionId: "h", prompt, workingSetDtus: dtus, ...opts }).consolidatedWorkingSet.length;

test("a real question keeps every DTU that was found for it", async () => {
  for (const q of ["how does kiln glazing work?", "is kiln glazing hard?", "what does the kiln do to glazing?"]) {
    const { text, kiln } = await chat(q);
    if (process.env.SHOW_TOKENS) console.error(`TOKENS ${q} dtus=${kiln} chars/4=${Math.round(text.length / 4)}`);
    assert.equal(harvested(q), 10, q);
    assert.ok(kiln >= 8, `${q}: ${kiln} of 10 reached the model`);
    assert.ok(!DHTP_PRESETS.some((p) => text.includes(p.template)), q);
  }
});

test("a tl;dr gets the short preset, and only then fewer DTUs", async () => {
  const { text, kiln } = await chat("tl;dr how kiln glazing works");
  assert.ok(text.includes(SUMMARIZE));
  assert.ok(kiln > 0 && kiln <= 5, `${kiln} DTUs`);
});

test("only small talk, a summary or a request for a short answer picks a preset", () => {
  const pick = (t) => dhtp.chatPreset(t)?.id ?? null;
  assert.equal(pick("yo"), "greeting_casual");
  assert.equal(pick("tl;dr this thread"), "summarize");
  assert.equal(pick("what is a glaze? keep it short"), "explain_concept");
  for (const t of ["hey, explain how glazing works in a gas kiln", "is it safe to eat off this glaze?", "who invented the kiln?", "design a kiln shed", "write a design brief for a kiln"]) assert.equal(pick(t), null, t);
});
