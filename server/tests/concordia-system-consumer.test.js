// Concordia integration consumer: flag gate, auth injection, money guard,
// sanitization, state, and the real gateway path (concordia:system).
import { test } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { WebSocket } from "ws";
import { createConcordiaSystemConsumer } from "../lib/concordia-system-consumer.js";
import { registerConcordiaSystem, concordiaSystemCatalog } from "../lib/concordia-integration-index.js";
import { mountGodotGateway } from "../lib/godot-gateway.js";

function fixture() {
  const c = createConcordiaSystemConsumer();
  c.register({
    id: "test.echo", ticket: "TEST", flag: "cf.test.echo", phase: 0,
    operations: {
      echo: { run: (ctx, input) => ({ ok: true, userId: ctx.userId, worldId: ctx.worldId, got: input.value ?? null }) },
      count: { run: (ctx) => { const n = (ctx.state.get("n") || 0) + 1; ctx.state.set("n", n); return { ok: true, n }; } },
      money: { run: () => ({ ok: true, ccMoved: 5 }) },
      weird: { run: () => ({ ok: true, m: new Map([["a", 1n]]), s: new Set([2]), f: () => 1 }) },
    },
  });
  return c;
}

test("flag off refuses and module never runs; flag on injects auth user", async () => {
  const c = fixture();
  const off = await c.dispatch({ userId: "u1", worldId: "w1", system: "test.echo", action: "echo", input: { value: 7, userId: "spoof" }, flags: {} });
  assert.equal(off.ok, false); assert.equal(off.reason, "flag_off"); assert.equal(off.legacy, true);
  const on = await c.dispatch({ userId: "u1", worldId: "w1", system: "test.echo", action: "echo", input: { value: 7, userId: "spoof" }, flags: { "cf.test.echo": true } });
  assert.equal(on.ok, true); assert.equal(on.userId, "u1"); assert.equal(on.got, 7);
});

test("unknown system/action, auth required, money guard, sanitize, state", async () => {
  const c = fixture(); const flags = { "cf.test.echo": true };
  assert.equal((await c.dispatch({ userId: "u1", system: "nope", action: "echo", flags })).reason, "unknown_system");
  assert.equal((await c.dispatch({ userId: "u1", system: "test.echo", action: "nope", flags })).reason, "unknown_action");
  assert.equal((await c.dispatch({ system: "test.echo", action: "echo", flags })).reason, "auth_required");
  const money = await c.dispatch({ userId: "u1", system: "test.echo", action: "money", flags });
  assert.equal(money.ok, false); assert.equal(money.reason, "money_off_guard"); assert.equal(money.ccMoved, 0);
  const weird = await c.dispatch({ userId: "u1", system: "test.echo", action: "weird", flags });
  assert.deepEqual(weird.m, { a: "1" }); assert.deepEqual(weird.s, [2]); assert.equal("f" in weird, false);
  assert.equal((await c.dispatch({ userId: "u1", worldId: "w", system: "test.echo", action: "count", flags })).n, 1);
  assert.equal((await c.dispatch({ userId: "u1", worldId: "w", system: "test.echo", action: "count", flags })).n, 2);
  c.forgetUser("u1");
  assert.equal((await c.dispatch({ userId: "u1", worldId: "w", system: "test.echo", action: "count", flags })).n, 1);
  assert.deepEqual(c.catalog().map((s) => s.id), ["test.echo"]);
});

test("gateway concordia:system + concordia:systems consumer path", async () => {
  registerConcordiaSystem({
    id: "test.gateway", ticket: "TEST", flag: "cf.test.gateway", phase: 0,
    operations: { ping: { run: (ctx, input) => ({ ok: true, pong: input.value ?? null, userId: ctx.userId }) } },
  });
  assert.ok(concordiaSystemCatalog().some((s) => s.id === "test.gateway"));
  let helloFlags = { "cf.test.gateway": true };
  const server = http.createServer();
  const gateway = mountGodotGateway(server, {
    verifyToken: (t) => (t === "good" ? { userId: "u9" } : null),
    getUser: (id) => ({ id, username: "tester" }),
    // Pass 3: master gate starts OFF (per-system on) to prove
    // server-side enforcement, then flips on for the success path.
    getHelloFlags: () => helloFlags,
    db: null,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/godot-ws`);
  const frames = [];
  ws.on("message", (raw) => frames.push(JSON.parse(raw.toString())));
  const waitFor = async (evt) => {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const f = frames.find((x) => x.evt === evt);
      if (f) return f;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timeout waiting ${evt}: ${JSON.stringify(frames)}`);
  };
  try {
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } }));
    await waitFor("hello");
    // Master off: catalog + dispatch refuse flag_off naming master,
    // even though the per-system flag is on (modified-client case).
    ws.send(JSON.stringify({ evt: "concordia:systems", data: { requestId: "r0" } }));
    const catOff = await waitFor("concordia:systems:result");
    assert.equal(catOff.data.ok, false);
    assert.equal(catOff.data.reason, "flag_off");
    assert.equal(catOff.data.flag, "cf.net.systemClient");
    assert.deepEqual(catOff.data.systems, []);
    ws.send(JSON.stringify({ evt: "concordia:system", data: { system: "test.gateway", action: "ping", worldId: "w1", input: { value: 1 }, requestId: "r0b" } }));
    const sysOff = await waitFor("concordia:system:result");
    assert.equal(sysOff.data.ok, false);
    assert.equal(sysOff.data.flag, "cf.net.systemClient");
    helloFlags = { "cf.test.gateway": true, "cf.net.systemClient": true };
    frames.length = 0;
    ws.send(JSON.stringify({ evt: "concordia:systems", data: { requestId: "r1" } }));
    const cat = await waitFor("concordia:systems:result");
    assert.equal(cat.data.ok, true);
    assert.ok(cat.data.systems.some((s) => s.id === "test.gateway"));
    ws.send(JSON.stringify({ evt: "concordia:system", data: { system: "test.gateway", action: "ping", worldId: "w1", input: { value: 42, userId: "spoof" }, requestId: "r2" } }));
    const res = await waitFor("concordia:system:result");
    assert.equal(res.data.ok, true); assert.equal(res.data.pong, 42);
    assert.equal(res.data.userId, "u9"); assert.equal(res.data.requestId, "r2");
  } finally {
    ws.close(); gateway.close();
    await new Promise((r) => server.close(r));
  }
});
