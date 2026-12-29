// Model editor server behaviour: version saves link to their parent and
// never overwrite it, licence class carries over verbatim, and optional
// AI operations stay hidden/refused without configuration.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aiConfig,
  inheritedLicenseClass,
  isGlb,
  modelEditorCapabilities,
  mountModelEditorRoutes,
  saveModelVersion,
} from "../lib/model-editor-routes.js";

function glbBytes() {
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scenes: [{ nodes: [] }] }));
  const pad = (4 - (json.length % 4)) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length, 8);
  header.writeUInt32LE(jsonChunk.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, jsonChunk]);
}

function fakeDeps(parent) {
  const STATE = { dtus: new Map([[parent.id, parent]]) };
  let seq = 0;
  return {
    STATE,
    db: null,
    uid: (prefix) => `${prefix}-new-${++seq}`,
    storeArtifact: async (id, bytes, mime, filename) => ({
      type: mime, sizeBytes: bytes.length, hash: `sha256:${id}`, filename,
    }),
    // Identity normalize: the real path is covered by glb-normalize tests;
    // here we pin version/licence behaviour around it.
    normalizeGlb: async (src, dest) => {
      const fs = await import("fs");
      await fs.promises.copyFile(src, dest);
      return { ok: true, path: dest };
    },
    recordStorageDelta: () => {},
    STORAGE_REASONS: { UPLOAD: "upload" },
    saveState: () => {},
  };
}

const parent = () => ({
  id: "dtu-parent",
  title: "Chair",
  domain: "general",
  ownerId: "user-1",
  meta: { ownerId: "user-1", version: 2, license_class: "blocked_pending", source: "fixture" },
  lineage: { parents: [], children: [] },
});

test("save-version stores a new record linked to parent id and version", async () => {
  const p = parent();
  const deps = fakeDeps(p);
  const result = await saveModelVersion({
    deps, userId: "user-1", parent: p, parentVersion: 2, title: "Chair edited", glbBytes: glbBytes(),
  });
  assert.equal(result.ok, true);
  assert.notEqual(result.dtuId, p.id);
  assert.equal(result.parentDtuId, "dtu-parent");
  assert.equal(result.parentVersion, 2);
  assert.equal(result.version, 3);
  const saved = deps.STATE.dtus.get(result.dtuId);
  assert.deepEqual(saved.lineage.parents, ["dtu-parent"]);
  assert.equal(saved.meta.parentDtuId, "dtu-parent");
  assert.equal(saved.meta.parentVersion, 2);
  assert.equal(saved.meta.version, 3);
  assert.equal(saved.ownerId, "user-1");
});

test("save-version never overwrites or mutates the parent", async () => {
  const p = parent();
  const before = JSON.stringify(p);
  const deps = fakeDeps(p);
  await saveModelVersion({ deps, userId: "user-1", parent: p, parentVersion: 2, title: "x", glbBytes: glbBytes() });
  assert.equal(JSON.stringify(deps.STATE.dtus.get("dtu-parent")), before);
  assert.equal(deps.STATE.dtus.size, 2);
});

test("edited versions keep the parent licence class, never upgraded", async () => {
  const p = parent();
  assert.equal(inheritedLicenseClass(p), "blocked_pending");
  const deps = fakeDeps(p);
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, glbBytes: glbBytes() });
  assert.equal(result.licenseClass, "blocked_pending");
  assert.equal(deps.STATE.dtus.get(result.dtuId).meta.license_class, "blocked_pending");

  const restricted = { id: "d2", meta: { source: "mixamo rig" } };
  assert.equal(inheritedLicenseClass(restricted), "in_game_only");
  const free = { id: "d3", meta: { license_class: "tradeable" } };
  assert.equal(inheritedLicenseClass(free), "tradeable");
});

test("AI capabilities are hidden without endpoint and key, and never expose them", () => {
  assert.deepEqual(modelEditorCapabilities({}), {
    ok: true, aiRetexture: false, aiRemesh: false, creditCost: null, perUserCap: null,
  });
  assert.equal(modelEditorCapabilities({ MODEL_EDITOR_AI_KEY: "secret" }).aiRetexture, false);
  const caps = modelEditorCapabilities({
    MODEL_EDITOR_AI_ENDPOINT: "https://example.invalid/op",
    MODEL_EDITOR_AI_KEY: "secret-value",
    MODEL_EDITOR_AI_CREDIT_COST: "3",
    MODEL_EDITOR_AI_PER_USER_CAP: "10",
  });
  assert.equal(caps.aiRetexture, true);
  assert.equal(caps.aiRemesh, true);
  assert.equal(caps.creditCost, 3);
  assert.equal(caps.perUserCap, 10);
  assert.ok(!JSON.stringify(caps).includes("secret-value"));
  assert.ok(!JSON.stringify(caps).includes("example.invalid"));
  assert.equal(aiConfig({}).configured, false);
});

test("isGlb rejects non-GLB bodies", () => {
  assert.equal(isGlb(glbBytes()), true);
  assert.equal(isGlb(Buffer.from("not a model at all.....")), false);
  assert.equal(isGlb(Buffer.alloc(4)), false);
});

// Route-level checks with a minimal express-like harness.
function harness(deps) {
  const routes = new Map();
  const app = {
    get: (path, fn) => routes.set(`GET ${path}`, fn),
    post: (path, fn) => routes.set(`POST ${path}`, fn),
  };
  mountModelEditorRoutes(app, deps);
  return routes;
}

function fakeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("AI route refuses when not configured, before any upstream call", async () => {
  const p = parent();
  const deps = { ...fakeDeps(p), env: {}, fetch: async () => { throw new Error("must not be called"); } };
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/ai/:op")(
    { user: { id: "user-1" }, params: { op: "retexture" }, headers: {}, [Symbol.asyncIterator]: async function* () {} },
    res,
  );
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.error, "not_configured");
});

test("AI route requires explicit credit-cost confirmation and enforces the cap", async () => {
  const p = parent();
  let upstreamCalls = 0;
  const deps = {
    ...fakeDeps(p),
    env: {
      MODEL_EDITOR_AI_ENDPOINT: "https://example.invalid/op",
      MODEL_EDITOR_AI_KEY: "k",
      MODEL_EDITOR_AI_CREDIT_COST: "2",
      MODEL_EDITOR_AI_PER_USER_CAP: "2",
    },
    fetch: async () => {
      upstreamCalls += 1;
      return { ok: true, arrayBuffer: async () => { const b = glbBytes(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } };
    },
  };
  const routes = harness(deps);
  const handler = routes.get("POST /api/model-editor/ai/:op");
  const req = (headers) => ({
    user: { id: "user-1" },
    params: { op: "remesh" },
    headers,
    [Symbol.asyncIterator]: async function* () { yield glbBytes(); },
  });

  const unconfirmed = fakeRes();
  await handler(req({ "x-parent-dtu-id": "dtu-parent" }), unconfirmed);
  assert.equal(unconfirmed.statusCode, 409);
  assert.equal(unconfirmed.body.error, "confirmation_required");
  assert.equal(unconfirmed.body.creditCost, 2);
  assert.equal(upstreamCalls, 0);

  const confirmed = fakeRes();
  await handler(req({ "x-parent-dtu-id": "dtu-parent", "x-confirm-credit-cost": "2" }), confirmed);
  assert.equal(confirmed.statusCode, 200);
  assert.equal(confirmed.body.ok, true);
  assert.equal(confirmed.body.creditsUsed, 2);
  assert.equal(upstreamCalls, 1);

  const capped = fakeRes();
  await handler(req({ "x-parent-dtu-id": "dtu-parent", "x-confirm-credit-cost": "2" }), capped);
  assert.equal(capped.statusCode, 429);
  assert.equal(capped.body.error, "cap_reached");
  assert.equal(upstreamCalls, 1);
});

test("save-version route refuses another user's parent", async () => {
  const p = parent();
  const deps = fakeDeps(p);
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/save-version")(
    {
      user: { id: "someone-else" },
      headers: { "x-parent-dtu-id": "dtu-parent" },
      [Symbol.asyncIterator]: async function* () { yield glbBytes(); },
    },
    res,
  );
  assert.equal(res.statusCode, 404);
  assert.equal(deps.STATE.dtus.size, 1);
});
