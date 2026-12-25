// MU-06 pin: reconnect + session resume behind cf.mmo.resume (default
// off). Flag on: hello issues a resume token; reconnecting with it
// reattaches the same user + rooms, resumed:true, no duplicate presence
// (older socket superseded). Flag off: hello carries no token (legacy).
// TEST clients only.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import { mountUnityGateway, getConcordiaHelloFlags } from "../lib/unity-bridge.js";

const deps = {
  verifyToken: async (t) => (t === "good" ? { userId: "TEST-resume-user" } : null),
  getUser: async (id) => ({ id, username: "TESTresume" }),
  heartbeatMs: 60000, authTimeoutMs: 5000,
};
async function withGateway(fn) {
  const server = http.createServer();
  const unity = mountUnityGateway(server, { ...deps });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try { return await fn(server.address().port, unity); }
  finally { try { unity.close?.(); } catch { /* already closed */ } await new Promise((r) => server.close(r)); }
}
function connect(port, authData) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/unity-ws`);
    const frames = [];
    const timer = setTimeout(() => reject(new Error("hello timeout")), 8000);
    ws.on("open", () => ws.send(JSON.stringify({ evt: "auth", data: authData })));
    ws.on("message", (buf) => {
      let msg; try { msg = JSON.parse(buf.toString()); } catch { return; }
      frames.push(msg);
      if (msg.evt === "hello") { clearTimeout(timer); resolve({ ws, hello: msg.data, frames }); }
    });
    ws.on("error", reject);
  });
}
const waitFor = (frames, evt, ms = 3000) => new Promise((resolve, reject) => {
  const t0 = Date.now();
  const tick = () => {
    const f = frames.find((m) => m.evt === evt);
    if (f) return resolve(f);
    if (Date.now() - t0 > ms) return reject(new Error(`no ${evt} frame`));
    setTimeout(tick, 20);
  }; tick();
});

test("MU-06 flag default off: hello has no session token", async () => {
  assert.equal(getConcordiaHelloFlags({})["cf.mmo.resume"], false);
  delete process.env.CONCORDIA_FF_MMO_RESUME;
  await withGateway(async (port) => {
    const { ws, hello } = await connect(port, { token: "good" });
    assert.equal(hello.flags["cf.mmo.resume"], false);
    assert.ok(!("sessionToken" in hello));
    ws.close();
  });
});

test("MU-06 resume reattaches user+rooms, dedupes presence, idempotent", async () => {
  process.env.CONCORDIA_FF_MMO_RESUME = "1";
  try {
    await withGateway(async (port, unity) => {
      const a = await connect(port, { token: "good" });
      assert.equal(a.hello.flags["cf.mmo.resume"], true);
      assert.ok(typeof a.hello.sessionToken === "string" && a.hello.sessionToken.length >= 16);
      a.ws.send(JSON.stringify({ evt: "room:join", data: { room: "world:concordia-hub" } }));
      await waitFor(a.frames, "room:joined");
      // Reconnect with the token while A is still open: B resumes, A is
      // superseded (no duplicate presence for the user).
      const b = await connect(port, { token: "good", resumeToken: a.hello.sessionToken });
      assert.equal(b.hello.resumed, true);
      assert.equal(b.hello.userId, "TEST-resume-user");
      assert.ok(b.hello.resumedRooms.includes("world:concordia-hub"));
      assert.deepEqual(b.hello.stateFetch, ["player:state"]);
      await waitFor(a.frames, "session:superseded");
      const liveForUser = [...unity.clients].filter(
        (c) => c.authenticated && c.userId === "TEST-resume-user" && c.ws.readyState === c.ws.OPEN);
      assert.equal(liveForUser.length, 1);
      // Idempotent: resuming again with the same token still works.
      const c = await connect(port, { token: "good", resumeToken: a.hello.sessionToken });
      assert.equal(c.hello.resumed, true);
      // A bogus token does not resume (fresh session, honest resumed:false).
      const d = await connect(port, { token: "good", resumeToken: "bogus-token-TEST" });
      assert.equal(d.hello.resumed, false);
      for (const x of [a, b, c, d]) try { x.ws.close(); } catch { /* already closed */ }
    });
  } finally { delete process.env.CONCORDIA_FF_MMO_RESUME; }
});
