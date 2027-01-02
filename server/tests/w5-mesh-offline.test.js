import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import {
  _resetMeshState,
  detectChannels,
  getChannelStatus,
  sendDTU,
  TRANSPORT_LIST,
} from "../lib/concord-mesh.js";
import { up as upHttpIdempotency } from "../migrations/614_http_idempotency.js";
import { createHttpIdempotencyMiddleware } from "../lib/http-idempotency.js";

test("mesh reports all seven transport states and never claims a wire it cannot use", async () => {
  _resetMeshState();
  const detected = await detectChannels({ interfaces: {} });
  const states = getChannelStatus();

  assert.deepEqual(Object.keys(detected), [...TRANSPORT_LIST]);
  assert.equal(states.length, 7);
  assert.ok(states.every((channel) => channel.available === false));
  assert.ok(states.every((channel) => channel.status === "inactive"));

  const result = sendDTU({ id: "offline-dtu", title: "field note" }, "broadcast");
  assert.equal(result.ok, true);
  assert.equal(result.mode, "store_forward");
  assert.equal(result.channel, null);
  assert.match(result.relayId, /^relay_/);
});

test("HTTP idempotency persists a queue ID and replays the stored response", () => {
  const db = new Database(":memory:");
  upHttpIdempotency(db);
  const middleware = createHttpIdempotencyMiddleware({ getDb: () => db });
  let routeRuns = 0;

  function invoke() {
    const req = {
      method: "POST",
      path: "/api/lens/run",
      originalUrl: "/api/lens/run",
      headers: { "idempotency-key": "oq_replay_123" },
      body: { domain: "dtu", action: "create" },
      actor: { userId: "user-1" },
    };
    const headers = new Map();
    const res = {
      statusCode: 200,
      setHeader(name, value) { headers.set(name, String(value)); },
      status(code) { this.statusCode = code; return this; },
      json(body) {
        this.body = body;
        return this;
      },
      send(body) {
        this.body = body;
        return this;
      },
      end() {
        return this;
      },
    };
    middleware(req, res, () => {
      routeRuns++;
      res.status(201).json({ ok: true, id: "server-row-1" });
    });
    return { res, headers };
  }

  const first = invoke();
  const replay = invoke();

  assert.equal(routeRuns, 1);
  assert.equal(first.res.statusCode, 201);
  assert.equal(replay.res.statusCode, 201);
  assert.deepEqual(replay.res.body, { ok: true, id: "server-row-1" });
  assert.equal(replay.headers.get("X-Idempotent-Replayed"), "true");

  const stored = db.prepare("SELECT * FROM http_idempotency_keys").get();
  assert.equal(stored.idempotency_key, "oq_replay_123");
  assert.equal(stored.status, "completed");
  assert.deepEqual(JSON.parse(stored.response_json), { ok: true, id: "server-row-1" });
});
