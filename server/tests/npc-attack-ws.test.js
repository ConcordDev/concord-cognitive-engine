// P0-14 — npc:attack over /unity-ws, pinned against the real gateway.
// The strike resolution itself is lib/npc-attack.js (shared with REST);
// this pin covers the WS contract the Unity client now speaks:
// validation acks, honest no_gateway without a db, and the hub
// Concordant-Law refusal reaching the client as an ack (that path
// resolves before any db query, so a stub db proves the wiring).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import { mountUnityGateway } from "../lib/unity-bridge.js";

const stubDeps = {
  verifyToken: async (token) => (token === "good" ? { userId: "u-striketest" } : null),
  getUser: async (id) => ({ id, username: "striketester" }),
  heartbeatMs: 60000,
  authTimeoutMs: 5000,
};

function roundTrip(port, sends) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/unity-ws`);
    const acks = [];
    const timer = setTimeout(() => reject(new Error("timed out waiting for npc:attack:ack")), 8000);
    ws.on("open", () => ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } })));
    ws.on("message", (buf) => {
      let msg;
      try { msg = JSON.parse(buf.toString()); } catch { return; }
      if (msg.evt === "hello" && acks.length === 0 && !roundTrip.sent) {
        roundTrip.sent = true;
        for (const data of sends) ws.send(JSON.stringify({ evt: "npc:attack", data }));
      }
      if (msg.evt !== "npc:attack:ack") return;
      acks.push(msg.data);
      if (acks.length === sends.length) {
        clearTimeout(timer);
        ws.close();
        resolve(acks);
      }
    });
    ws.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

async function withGateway(deps, fn) {
  roundTrip.sent = false;
  const server = http.createServer();
  const unity = mountUnityGateway(server, { ...stubDeps, ...deps });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try { return await fn(server.address().port); }
  finally {
    try { unity.close?.(); } catch { /* already closed */ }
    await new Promise((r) => server.close(r));
  }
}

test("P0-14 npc:attack validation + no_gateway acks are honest", async () => {
  const acks = await withGateway({}, (port) => roundTrip(port, [
    {},
    { npcId: "wolf_1" },
    { npcId: "wolf_1", worldId: "sundering" },
  ]));
  assert.deepEqual(acks.map((a) => [a.ok, a.reason, a.status]), [
    [false, "missing_npc", 400],
    [false, "missing_world", 400],
    [false, "no_gateway", 503],
  ]);
});

test("P0-14 npc:attack hub strike is refused by Concordant Law, acked verbatim", async () => {
  const acks = await withGateway({ db: {} }, (port) => roundTrip(port, [
    { npcId: "wolf_1", worldId: "concordia-hub" },
  ]));
  assert.equal(acks[0].ok, false);
  assert.equal(acks[0].error, "concordant_law_refusal");
  assert.equal(acks[0].status, 403);
});
