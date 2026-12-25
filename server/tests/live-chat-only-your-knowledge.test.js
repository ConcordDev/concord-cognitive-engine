// A live-streamed chat answer draws only on DTUs the asker may read. Real
// server, real sockets, and a stand-in model that records what it is sent.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

const sent = [];
const brain = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url !== "/api/chat") { res.statusCode = 404; return res.end("{}"); }
    sent.push(raw);
    return res.end(`${JSON.stringify({ message: { role: "assistant", content: "Water it weekly." }, done: true, done_reason: "stop" })}\n`);
  });
});
await new Promise((r) => { brain.listen(0, "127.0.0.1", r); });
const url = `http://127.0.0.1:${brain.address().port}`;
const PORT = 16900 + (process.pid % 400);
const BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, {
  NODE_ENV: "test", CONCORD_FORCE_LISTEN: "true", PORT: String(PORT), CONCORD_AI_INTENSITY: "normal",
  CONCORD_RATE_LIMIT_BYPASS: "1", CONCORD_LOAD_SHED_ENABLED: "0",
  BRAIN_CONSCIOUS_URL: url, BRAIN_SUBCONSCIOUS_URL: url, BRAIN_UTILITY_URL: url, BRAIN_REPAIR_URL: url,
});
delete process.env.CONCORD_NO_LISTEN;
const { __TEST__: T } = await import("../server.js");
registerServerCleanExit(() => T);

const run = Date.now();
const sockets = [];
let owner; let other;

async function signUp(username) {
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, email: `${username}@example.test`, password: "Live_Chat_12345!", dateOfBirth: "1990-01-01" }),
  });
  const j = await res.json();
  assert.ok(j.token && j.user?.id, JSON.stringify(j));
  return { token: j.token, id: j.user.id };
}

/** Ask over a socket the way the chat page does; resolves when the answer is complete. */
function ask(user, prompt) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace("http", "ws")}/socket.io/?EIO=4&transport=websocket`);
    sockets.push(ws);
    ws.on("error", reject);
    ws.on("message", (m) => {
      const s = String(m);
      if (s.startsWith("0")) ws.send(`40${JSON.stringify({ token: user.token })}`);
      else if (s.startsWith("44")) reject(new Error(s));
      else if (s.startsWith("40")) ws.send(`42${JSON.stringify(["chat:message", { sessionId: `live-${user.id}-${sent.length}`, prompt }])}`);
      else if (s === "2") ws.send("3");
      else if (s.startsWith("42") && s.includes("chat:complete")) resolve(JSON.parse(s.slice(2))[1]);
    });
  });
}

before(async () => {
  T.BRAIN.conscious.enabled = true;
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* booting */ }
    assert.ok(i < 100, "server did not start");
    await new Promise((r) => { setTimeout(r, 300); });
  }
  owner = await signUp(`liveown${run}`);
  other = await signUp(`liveoth${run}`);
  const base = { tier: "regular", status: "active", source: "user", tags: [], human: { summary: "" }, core: {}, meta: {} };
  T.STATE.dtus.set("orchid_private", { ...base, id: "orchid_private", title: "Zorchids diary", content: "SECRET-ORCHID kept in the hallway", ownerId: owner.id, visibility: "private", scope: "local" });
  T.STATE.dtus.set("orchid_public", { ...base, id: "orchid_public", title: "Zorchids basics", content: "PUBLIC-ORCHID needs bright shade", ownerId: owner.id, visibility: "public", scope: "global" });
});
after(() => { for (const s of sockets) s.terminate(); brain.closeAllConnections?.(); brain.close(); });

const forgetBeacons = () => { for (const d of [...T.STATE.dtus.values()]) if (d.type === "MESH_BEACON") T.STATE.dtus.delete(d.id); };

test("someone else's private DTU never reaches the model; a public one does", async () => {
  forgetBeacons();
  sent.length = 0;
  const done = await ask(other, "how do my zorchids do?");
  assert.equal(done.streamed, true);
  const all = sent.join("\n");
  assert.ok(all.includes("PUBLIC-ORCHID"));
  assert.ok(!all.includes("SECRET-ORCHID"));
});

test("the owner's own private DTU is still used for the owner", async () => {
  forgetBeacons();
  sent.length = 0;
  await ask(owner, "how do my zorchids do?");
  assert.ok(sent.join("\n").includes("SECRET-ORCHID"));
});

test("a DTU whose content is not text does not cost the answer its knowledge", async () => {
  const mine = T.STATE.dtus.get("orchid_public");
  T.STATE.dtus.delete("orchid_public");
  T.STATE.dtus.set("odd_content", { ...mine, id: "odd_content", title: "Beacon", content: { type: "mesh_beacon" } });
  T.STATE.dtus.set("orchid_public", mine);
  sent.length = 0;
  await ask(other, "how do my zorchids do?");
  assert.ok(sent.join("\n").includes("PUBLIC-ORCHID"));
});

test("a new chat takes its style from the person's own chats, never someone else's", async () => {
  T.STATE.dtus.set("mega_chat_style", { id: "mega_chat_style", tier: "mega", title: "Chat", tags: [], ownerId: owner.id, visibility: "private", scope: "local", machine: { kind: "chat_mega", userId: owner.id, styleVector: { formality: 0.93 } }, meta: {} });
  const formality = async (user) => {
    const sessionId = `style-${user.id}`;
    await T.runMacro("chat", "respond", { prompt: "what is 6 * 7", sessionId }, { ...T.makeCtx(null), actor: { userId: user.id, role: "member" } });
    return T.STATE.styleVectors.get(sessionId).formality;
  };
  assert.notEqual(await formality(other), 0.93);
  assert.equal(await formality(owner), 0.93);
});
