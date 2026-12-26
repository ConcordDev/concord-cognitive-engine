// The heartbeat can run on another machine (PR-F10): the worker groups, the
// server applies each batch once, and only one of them runs.
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

const TOKEN = "a-worker-token-that-is-long-enough";
Object.assign(process.env, { CONCORD_NO_LISTEN: "true", CONCORD_HEARTBEAT_MODE: "remote", CONCORD_HEARTBEAT_WORKER_TOKEN: TOKEN, CONCORD_HEARTBEAT_APPLY_MAX_RSS_MB: "100000" });
// Some CI jobs turn the heartbeat off altogether; that answer comes first and
// would hide the one this file is about.
delete process.env.CONCORD_DISABLE_HEARTBEAT;
const { __TEST__ } = await import("../server.js");
registerServerCleanExit(() => __TEST__);
const { STATE, db, app } = __TEST__;
const { createHeartbeatWorker } = await import("../workers/heartbeat-worker.js");
const lease = await import("../lib/heartbeat-lease.js");
const { callerIsPrivate, createHeartbeatWorkerRouter } = await import("../routes/heartbeat-worker.js");

let server, url;
const keep = { dtus: STATE.dtus, settings: STATE.settings };
const post = (path, body, headers = {}) => fetch(`${url}/api/internal/heartbeat${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, ...headers }, body: JSON.stringify(body) });
const megas = () => [...STATE.dtus.values()].filter((d) => d.tier === "mega").length;
const members = [1, 2, 3, 4, 5, 6].map((i) => `tide-${i}`);
const newWorker = (more = {}) => createHeartbeatWorker({ writerUrl: url, token: TOKEN, owner: "bench", ...more });

before(async () => {
  server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((r) => { server.once("listening", r); });
  url = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => {
  STATE.settings = { ...keep.settings, heartbeatEnabled: true, consolidationLastRunAt: 0 };
  STATE.dtus = new Map();
  for (const t of ["dtu_store", "heartbeat_worker_lease", "heartbeat_worker_batches"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("DELETE FROM runtime_config_kv WHERE key = 'dtu.consolidation.lastRunAt'").run();
  for (const id of members) {
    const d = {
      id, title: `Harbor tide ledger ${id}`, tier: "regular", scope: "personal", visibility: "private", status: "active", source: "user",
      tags: ["harbor-tide", "ledger-cluster"], creator_id: "tester", core: { claims: [], definitions: [], invariants: [], examples: [] },
      cretiHuman: `Distinct piling note ${id}.`, lineage: { parents: [], children: [] }, meta: { createdBy: "tester" },
    };
    STATE.dtus.set(id, d);
    db.prepare("INSERT INTO dtu_store (id, title, tier, created_at, updated_at, data) VALUES (?, ?, 'regular', '2026-01-01', '2026-01-01', ?)").run(id, d.title, JSON.stringify(d));
  }
});
after(() => { STATE.dtus = keep.dtus; STATE.settings = keep.settings; server.closeAllConnections?.(); server.close(); });

test("one worker cycle turns related thoughts into a MEGA, and the same batch sent again changes nothing", async () => {
  const sent = [];
  const spy = async (u, o) => { if (String(u).endsWith("/apply")) sent.push(JSON.parse(o.body)); return fetch(u, o); };
  assert.deepEqual(await newWorker({ fetchImpl: spy }).cycle(), { did: "consolidated" });

  assert.equal(sent[0].ops[0].op, "promote");
  assert.deepEqual(sent[0].ops[0].clusters[0].slice().sort(), members);
  assert.equal(megas(), 1);
  assert.ok(members.every((id) => !STATE.dtus.has(id)), "the members were archived into it");
  assert.ok(STATE.settings.consolidationLastRunAt > 0);

  const again = await (await post("/apply", sent[0])).json();
  assert.equal(again.repeated, true);
  assert.equal(megas(), 1);
  assert.equal(lease.remoteHeartbeatStatus(db).itemsApplied, 1);
});

test("the server's own heartbeat stays off, with the worker live and after it goes quiet", async () => {
  await newWorker().cycle();
  assert.equal(lease.heartbeatRunsHere(db), false);
  assert.equal(__TEST__._startGovernorHeartbeat().reason, "remote_mode");
  assert.equal(lease.remoteHeartbeatStatus(db).worker, "working");

  const later = Date.now() + 10 * 60_000;
  assert.equal(lease.heartbeatRunsHere(db, { now: later }), false);
  assert.equal(lease.remoteHeartbeatStatus(db, { now: later }).worker, "down");
  const fallback = { ...process.env, CONCORD_HEARTBEAT_LOCAL_FALLBACK: "1" };
  assert.equal(lease.heartbeatRunsHere(db, { env: fallback, now: later, upSince: 0 }), true);
  assert.equal(lease.heartbeatRunsHere(db, { env: fallback, upSince: 0 }), false, "not while the worker is live");
});

test("only one worker holds the lease, and a server running its own heartbeat refuses both", async () => {
  await newWorker().cycle();
  const other = await post("/lease", { owner: "someone-else" });
  assert.equal(other.status, 409);
  assert.equal((await post("/apply", { batchId: "b1", owner: "someone-else", ops: [{ op: "consolidated" }] })).status, 409);
  process.env.CONCORD_HEARTBEAT_MODE = "local";
  try { assert.equal((await (await post("/lease", { owner: "bench" })).json()).error, "heartbeat_is_local"); }
  finally { process.env.CONCORD_HEARTBEAT_MODE = "remote"; }
});

test("told to wait, the worker waits, then sends the same batch", async () => {
  let clock = Date.now(), busy = true;
  const ids = [];
  const spy = async (u, o) => {
    if (!String(u).endsWith("/apply")) return fetch(u, o);
    ids.push(JSON.parse(o.body).batchId);
    return busy ? new Response("{}", { status: 429, headers: { "retry-after": "40" } }) : fetch(u, o);
  };
  const w = newWorker({ fetchImpl: spy, now: () => clock });
  assert.equal((await w.cycle()).did, "waiting");
  assert.equal((await w.cycle()).did, "waiting");
  assert.equal(ids.length, 1, "no hammering");
  clock += 41_000; busy = false;
  assert.equal((await w.cycle()).did, "consolidated");
  assert.equal(ids[1], ids[0]);
  assert.equal(megas(), 1);
});

test("the server asks it to wait when memory is high", async () => {
  await newWorker().cycle();
  process.env.CONCORD_HEARTBEAT_APPLY_MAX_RSS_MB = "1";
  try {
    const r = await post("/apply", { batchId: "b2", owner: "bench", ops: [{ op: "consolidated" }] });
    assert.equal(r.status, 503);
    assert.ok(Number(r.headers.get("retry-after")) > 0);
  } finally { process.env.CONCORD_HEARTBEAT_APPLY_MAX_RSS_MB = "100000"; }
});

test("no token, a wrong token, or a caller from outside is refused", async () => {
  const body = { batchId: "b3", owner: "bench", ops: [{ op: "consolidated" }] };
  assert.equal((await post("/apply", body, { authorization: "" })).status, 401);
  assert.equal((await post("/apply", body, { authorization: "Bearer nope" })).status, 401);
  assert.equal((await post("/apply", body, { "x-forwarded-for": "203.0.113.9" })).status, 404, "came in through the public proxy");
  delete process.env.CONCORD_HEARTBEAT_WORKER_TOKEN;
  try { assert.equal((await post("/apply", body)).status, 404); } finally { process.env.CONCORD_HEARTBEAT_WORKER_TOKEN = TOKEN; }

  const from = (ip, headers = {}) => callerIsPrivate({ headers, socket: { remoteAddress: ip } });
  assert.deepEqual(["127.0.0.1", "::ffff:100.64.0.7", "fd7a:115c:a1e0::1"].map((ip) => from(ip)), [true, true, true]);
  assert.deepEqual(["100.128.0.1", "10.0.0.5", "203.0.113.9"].map((ip) => from(ip)), [false, false, false]);
});

test("switched off in Concord, the worker does nothing", async () => {
  STATE.settings.heartbeatEnabled = false;
  assert.equal((await newWorker().cycle()).did, "switched_off");
  assert.equal(megas(), 0);
});

test("a new thought is saved as a small private one whatever the worker says, and needs evidence", async () => {
  await newWorker().cycle();
  const dtu = { title: "Tide timing sets the ledger's closing hour", tags: ["harbor-tide"], tier: "hyper", scope: "global", creator_id: "someone", human: { summary: "The ledger closes an hour after the evening high tide, because the last barge can only leave then." }, core: { claims: ["The last barge leaves within an hour of high tide."] } };
  const send = async (id, d) => (await (await post("/apply", { batchId: id, owner: "bench", ops: [{ op: "create", kind: "dream", dtu: d }] })).json()).results[0];
  assert.equal((await send("c1", dtu)).reason, "no_evidence");
  const parent = [...STATE.dtus.keys()][0];
  const r = await send("c2", { ...dtu, lineage: { parents: [parent] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  const saved = STATE.dtus.get(r.id);
  assert.equal(saved.tier, "regular");
  assert.equal(saved.scope, "local");
  assert.notEqual(saved.creator_id, "someone");
});

test("a read replica serves the reading and nothing else", async () => {
  const replica = express().use("/api/internal/heartbeat", createHeartbeatWorkerRouter({ getDb: () => db, readOnly: true }));
  const s = http.createServer(replica).listen(0, "127.0.0.1");
  await new Promise((r) => { s.once("listening", r); });
  const at = `http://127.0.0.1:${s.address().port}/api/internal/heartbeat`;
  const headers = { authorization: `Bearer ${TOKEN}`, connection: "close" };
  try {
    const page = await (await fetch(`${at}/dtus?limit=4`, { headers })).json();
    assert.deepEqual([page.dtus.length, page.more], [4, true]);
    assert.equal(page.dtus[0].cretiHuman, undefined, "only what grouping needs");
    assert.equal((await fetch(`${at}/lease`, { method: "POST", headers })).status, 404);
  } finally { s.close(); }
});
