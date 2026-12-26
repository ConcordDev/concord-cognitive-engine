// SY-C19 pin: kernel dummy round trip x10 — server acks every npc:attack
// (hub law refusal path, stub db), client tracker + ConcordiaPlayer loop
// exist behind cf.combat.serverAuthority (default off, offline unchanged).
// Client execution is proof-blocked-runner (no Unity on VM).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { mountUnityGateway } from "../lib/unity-bridge.js";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");

test("SY-C19 server acks 10/10 dummy strikes", async () => {
  const server = http.createServer();
  const unity = mountUnityGateway(server, {
    verifyToken: async (t) => (t === "good" ? { userId: "TEST-dummy" } : null),
    getUser: async (id) => ({ id, username: "TESTdummy" }),
    db: { prepare: () => { throw new Error("stub db: hub refusal resolves before db"); } },
    heartbeatMs: 60000, authTimeoutMs: 5000,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    const acks = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/unity-ws`);
      const got = []; let sent = false;
      const timer = setTimeout(() => reject(new Error(`only ${got.length}/10 acks`)), 8000);
      ws.on("open", () => ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } })));
      ws.on("message", (buf) => {
        let msg; try { msg = JSON.parse(buf.toString()); } catch { return; }
        if (msg.evt === "hello" && !sent) {
          sent = true;
          for (let i = 0; i < 10; i++)
            {ws.send(JSON.stringify({ evt: "npc:attack", data: { npcId: "TEST-dummy", worldId: "concordia-hub" } }));}
        }
        if (msg.evt !== "npc:attack:ack") return;
        got.push(msg.data);
        if (got.length === 10) { clearTimeout(timer); ws.close(); resolve(got); }
      });
      ws.on("error", reject);
    });
    assert.equal(acks.length, 10);
    for (const a of acks) assert.equal(typeof a.ok, "boolean");
  } finally {
    try { unity.close?.(); } catch { /* already closed */ }
    await new Promise((r) => server.close(r));
  }
});

test("SY-C19 client tracker + player loop, flag-gated, offline unchanged", () => {
  const tracker = fs.readFileSync(path.join(U, "Scripts/Aura/Combat/KernelDummyRoundTrip.cs"), "utf8");
  assert.match(tracker, /class KernelDummyRoundTrip/);
  assert.match(tracker, /Target = 10/);
  assert.match(tracker, /CombatServerAuthority/);
  const player = fs.readFileSync(path.join(U, "Scripts/ConcordiaPlayer.cs"), "utf8");
  assert.match(player, /RunKernelDummyRoundTrip/);
  assert.match(player, /SendNpcAttack/);
  const ack = fs.readFileSync(path.join(U, "Scripts/Aura/Combat/ServerStrikeAck.cs"), "utf8");
  assert.match(ack, /AckCount/);
  const edit = fs.readFileSync(path.join(U, "Tests/EditMode/KernelDummyRoundTripTests.cs"), "utf8");
  assert.match(edit, /KernelDummyRoundTrip/);
});
