// MU-04 pin: single position stream per user behind cf.mmo.singleStream
// (default off). Flag on: newest connection owns player:move; the older
// connection's moves are refused (player:move:refused, not forwarded).
// Flag off: both streams forward exactly as before. TEST clients only.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import { mountUnityGateway, getConcordiaHelloFlags } from "../lib/unity-bridge.js";

async function withGateway(fn) {
  const forwarded = [];
  const server = http.createServer();
  const unity = mountUnityGateway(server, {
    verifyToken: async (t) => (t === "good" ? { userId: "TEST-stream-user" } : null),
    getUser: async (id) => ({ id, username: "TESTstream" }),
    onClientMessage: (client, evt, data) => forwarded.push({ clientId: client.id, evt, data }),
    heartbeatMs: 60000, authTimeoutMs: 5000,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try { return await fn(server.address().port, forwarded); }
  finally { try { unity.close?.(); } catch { /* already closed */ } await new Promise((r) => server.close(r)); }
}
function connect(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/unity-ws`);
    const frames = [];
    const timer = setTimeout(() => reject(new Error("hello timeout")), 8000);
    ws.on("open", () => ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } })));
    ws.on("message", (buf) => {
      let msg; try { msg = JSON.parse(buf.toString()); } catch { return; }
      frames.push(msg);
      if (msg.evt === "hello") { clearTimeout(timer); resolve({ ws, hello: msg.data, frames }); }
    });
    ws.on("error", reject);
  });
}
const settle = () => new Promise((r) => setTimeout(r, 250));
const move = (ws, x) => ws.send(JSON.stringify({ evt: "player:move", data: { x, y: 0, z: 0 } }));

test("MU-04 flag default off: both streams forward (legacy unchanged)", async () => {
  assert.equal(getConcordiaHelloFlags({})["cf.mmo.singleStream"], false);
  delete process.env.CONCORDIA_FF_MMO_SINGLE_STREAM;
  await withGateway(async (port, forwarded) => {
    const a = await connect(port); const b = await connect(port);
    move(a.ws, 1); move(b.ws, 2); await settle();
    assert.equal(forwarded.filter((f) => f.evt === "player:move").length, 2);
    assert.equal(a.frames.filter((f) => f.evt === "player:move:refused").length, 0);
    a.ws.close(); b.ws.close();
  });
});

test("MU-04 flag on: newest supersedes, older refused and not forwarded", async () => {
  process.env.CONCORDIA_FF_MMO_SINGLE_STREAM = "1";
  try {
    await withGateway(async (port, forwarded) => {
      const a = await connect(port);
      move(a.ws, 1); await settle();
      assert.equal(forwarded.length, 1, "sole connection owns its stream");
      const b = await connect(port); // newest supersedes
      move(a.ws, 2); move(b.ws, 3); await settle();
      const moves = forwarded.filter((f) => f.evt === "player:move");
      assert.deepEqual(moves.map((m) => m.data.x), [1, 3], "older move refused, newest forwarded");
      const refused = a.frames.filter((f) => f.evt === "player:move:refused");
      assert.equal(refused.length, 1);
      assert.equal(refused[0].data.reason, "superseded_stream");
      a.ws.close(); b.ws.close();
    });
  } finally { delete process.env.CONCORDIA_FF_MMO_SINGLE_STREAM; }
});
