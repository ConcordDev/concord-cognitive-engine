// "Keep it brief" is for greetings. A real question is asked for a full answer
// by every prompt chat sends (PR-F4).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.NODE_ENV = "test";
process.env.CONCORD_NO_LISTEN = "true";
process.env.CONCORD_AI_INTENSITY = "normal";
process.env.CONCORD_CHAT_AGENT_ROUTE = "0"; // the plain chat path

const BRIEF = /\bbrief(?:ly)?\b|\bconcise\b|short friendly|one or two sentences|match the user's energy|matched to the user's energy|small talk stays small/i;
const DRAMA = /No theatrics/;
const QUESTION = "explain how MEGA consolidation works";
const CHAT = { role: "assistant", content: "Morning! What are you working on?" };

const sent = [];
const brain = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.writeHead(404); return res.end("{}"); }
    sent.push(JSON.parse(body).messages.filter((m) => m.role === "system").map((m) => m.content).join("\n"));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: { role: "assistant", content: "Here is how it goes." }, done: true, done_reason: "stop" }));
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
for (const k of ["CONSCIOUS", "SUBCONSCIOUS", "UTILITY", "REPAIR"]) process.env[`BRAIN_${k}_URL`] = `http://127.0.0.1:${brain.address().port}`;

const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);
const { buildConsciousPrompt } = await import("../prompts/conscious.js");
const { compactVoiceBlock } = await import("../prompts/voice.js");
const { finalizeConversationalSystemPrompt } = await import("../lib/prompt-registry.js");
const policy = await import("../lib/chat-reply-policy.js");

before(() => {
  T.BRAIN.conscious.enabled = true;
  // A real account. An id with no account draws on the background AI pool, which is
  // released hour by hour from midnight UTC, so this failed in the day's first hour.
  (T.STATE?.db || globalThis._concordDB)
    .prepare("INSERT OR IGNORE INTO users (id, username, email, password_hash, created_at) VALUES ('u-brief', 'u-brief', 'u-brief@example.com', 'x', '2026-01-01T00:00:00.000Z')").run();
});

const promptFor = (message, voice) => {
  const smallTalk = policy.isSmallTalkTurn?.(message);
  return finalizeConversationalSystemPrompt(buildConsciousPrompt({ voice, smallTalk }), "chat", { smallTalk });
};
/** Every system message the model gets for `message`, in a chat that already has history. */
const chat = async (message, sessionId) => {
  sent.length = 0;
  const out = await T.runMacro("chat", "respond", { prompt: message, sessionId }, { ...T.makeCtx(null), actor: { userId: "u-brief", role: "member" } });
  assert.equal(out.ok, true);
  assert.ok(sent.length, "the model was called");
  return sent[0];
};

test("a greeting is still asked for a short reply, without the old persona", () => {
  for (const voice of ["street", "conscious"]) {
    const p = promptFor("yo", voice);
    assert.match(p, /"yo" gets a short friendly hey/);
    assert.match(p, DRAMA);
  }
});

test("a real question carries no brevity instruction, and is asked for a full answer", () => {
  for (const voice of ["street", "conscious"]) {
    for (const p of [promptFor(QUESTION, voice), compactVoiceBlock(voice)]) {
      assert.doesNotMatch(p, BRIEF);
      assert.match(p, /as fully as the question needs/);
      assert.match(p, /No padding/);
      assert.match(p, DRAMA);
    }
  }
});

test("the note beside the user's turn follows the same rule and still rejects the old style", () => {
  const note = (text) => policy.withChatToneReminder([{ role: "user", content: "hi" }, CHAT, { role: "user", content: text }])[2].content;
  assert.match(note("yo"), /brief for small talk/);
  assert.doesNotMatch(note(QUESTION), BRIEF);
  for (const t of ["yo", QUESTION]) assert.match(note(t), /dramatic style.*Don't continue it/s);
});

test("a yes to the assistant's own question is not small talk", () => {
  const offer = [{ role: "assistant", content: "Want me to walk through the whole derivation?" }];
  assert.equal(policy.isSmallTalkTurn("yes", offer), false);
  assert.equal(policy.isSmallTalkTurn("yes", [{ role: "assistant", content: "Done." }]), true);
  assert.equal(policy.isSmallTalkTurn("thanks", offer), true);
});

test("what chat really sends: six short questions later, still no brevity instruction", async () => {
  for (const x of ["jazz", "opera", "tea", "maps", "trains", "winter"]) await chat(`what is your opinion of ${x}?`, "s-brief");
  const all = await chat("tell me what you think about chess", "s-brief");
  // The tool list has fields named "brief"; those lines are not instructions about the reply.
  assert.deepEqual(all.split("\n").filter((l) => BRIEF.test(l) && !/^- \w+: .*Params: \{/.test(l)), []);
  assert.match(all, /as fully as the question needs/);
  assert.match(await chat("yo", "s-brief"), /short friendly hey/);
});
