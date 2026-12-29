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
  artifact: { type: "model/gltf-binary", diskPath: "/fixture.glb" },
  meta: { ownerId: "user-1", version: 2, type: "model", license_class: "blocked_pending", source: "fixture" },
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

test("save-version never overwrites the parent; only its lineage gains the child", async () => {
  const p = parent();
  const before = JSON.parse(JSON.stringify(p));
  const deps = fakeDeps(p);
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, title: "x", glbBytes: glbBytes() });
  const after = JSON.parse(JSON.stringify(deps.STATE.dtus.get("dtu-parent")));
  assert.deepEqual(after.lineage.children, [result.dtuId]);
  delete after.lineage.children; delete before.lineage.children;
  assert.deepEqual(after, before);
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
    capWindowDays: null, used: null, remaining: null, sparksBalance: null,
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
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER NOT NULL DEFAULT 0);
           CREATE TABLE sparks_ledger (id TEXT PRIMARY KEY, user_id TEXT, delta INTEGER, reason TEXT, world_id TEXT);
           INSERT INTO users (id, sparks) VALUES ('user-1', 100);`);
  const deps = {
    ...fakeDeps(p),
    db,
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

// ── Cure pins (independent audit send-back) ──────────────────────────────
import Database from "better-sqlite3";
import { classifyProvenance, marketplaceLicenseDenial } from "../lib/asset-license-gate.js";
import { inspectGlb, mostRestrictiveLicenseClass, ownedItems } from "../lib/model-editor-routes.js";

function glbWithJson(json) {
  const raw = Buffer.from(JSON.stringify(json));
  const pad = (4 - (raw.length % 4)) % 4;
  const chunk = Buffer.concat([raw, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + chunk.length, 8);
  header.writeUInt32LE(chunk.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, chunk]);
}

test("licence: save carries raw-asset/creative provenance so the gate still refuses", async () => {
  const p = {
    id: "dtu-creative", title: "Design", ownerId: "user-1", domain: "general",
    artifact: { type: "model/gltf-binary", diskPath: "/x.glb" },
    meta: { ownerId: "user-1", version: 1, license_class: "blocked_pending", isRawAsset: true,
      file: "design.glb", design_origin: "conkay_creative", source: "meshy" },
    lineage: { parents: [], children: [] },
  };
  const deps = fakeDeps(p);
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, glbBytes: glbBytes() });
  const saved = deps.STATE.dtus.get(result.dtuId);
  assert.equal(saved.meta.license_class, "blocked_pending");
  assert.equal(saved.meta.isRawAsset, true);
  assert.match(saved.meta.file, /\.glb$/);
  assert.equal(saved.meta.design_origin, "conkay_creative");
  assert.match(saved.meta.label, /Concordia design via ConKay/);
  const denial = marketplaceLicenseDenial(saved, { enabled: true });
  assert.equal(denial?.code, "LICENSE_BLOCKED_PENDING");
});

test("licence: most restrictive of parent + merged/texture sources wins", async () => {
  assert.equal(mostRestrictiveLicenseClass(["tradeable", "in_game_only"]), "in_game_only");
  assert.equal(mostRestrictiveLicenseClass(["tradeable", "unknown"]), "unknown");
  assert.equal(mostRestrictiveLicenseClass(["in_game_only", "blocked_pending"]), "blocked_pending");
  const p = { id: "p1", title: "Free", ownerId: "user-1", artifact: { type: "model/gltf-binary" },
    meta: { version: 1, license_class: "tradeable", source: "concord" }, lineage: { parents: [], children: [] } };
  const blocked = { id: "s1", title: "Blocked", ownerId: "user-1", artifact: { type: "model/gltf-binary" },
    meta: { license_class: "blocked_pending", source: "meshy", isRawAsset: true }, lineage: { parents: [], children: [] } };
  const deps = fakeDeps(p); deps.STATE.dtus.set("s1", blocked);
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, sources: [blocked], glbBytes: glbBytes() });
  const saved = deps.STATE.dtus.get(result.dtuId);
  assert.equal(result.licenseClass, "blocked_pending");
  assert.equal(saved.meta.license_class, "blocked_pending");
  assert.deepEqual(saved.lineage.parents.sort(), ["p1", "s1"]);
  assert.ok(blocked.lineage.children.includes(result.dtuId));
  assert.equal(marketplaceLicenseDenial(saved, { enabled: true })?.code, "LICENSE_BLOCKED_PENDING");
});

test("licence: local file import is honestly unknown and cannot be upgraded by markers", async () => {
  const p = { id: "p1", title: "Free", ownerId: "user-1", artifact: { type: "model/gltf-binary" },
    meta: { version: 1, license_class: "tradeable", source: "concord" }, lineage: { parents: [], children: [] } };
  const deps = fakeDeps(p);
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, localImport: true, glbBytes: glbBytes() });
  const saved = deps.STATE.dtus.get(result.dtuId);
  assert.equal(result.licenseClass, "unknown");
  assert.equal(saved.meta.license_class, "unknown");
  assert.equal(classifyProvenance(saved).licenseClass, "unknown");
});

test("lineage: version is server-derived monotonic, client spoof ignored, children updated", async () => {
  const p = parent(); p.artifact = { type: "model/gltf-binary" };
  const deps = fakeDeps(p);
  // Existing sibling at version 7 (parent meta says 2): next must be 8.
  deps.STATE.dtus.set("sib", { id: "sib", ownerId: "user-1", meta: { parentDtuId: "dtu-parent", version: 7 }, lineage: { parents: ["dtu-parent"], children: [] } });
  const r1 = await saveModelVersion({ deps, userId: "user-1", parent: p, parentVersion: 999, glbBytes: glbBytes() });
  assert.equal(r1.version, 8);
  assert.equal(r1.parentVersion, 2);
  assert.ok(p.lineage.children.includes(r1.dtuId));
  const r2 = await saveModelVersion({ deps, userId: "user-1", parent: p, parentVersion: 1, glbBytes: glbBytes() });
  assert.equal(r2.version, 9);
  assert.notEqual(r1.dtuId, r2.dtuId);
});

test("owned pickers list real shapes with streamable URLs only", () => {
  const STATE = { dtus: new Map([
    ["media-model", { id: "media-model", title: "Gen", type: "media", author: "user-1", mediaType: "model",
      mimeType: "model/gltf-binary", storageRef: { artifactRef: { diskPath: "/a.glb", type: "model/gltf-binary" } }, createdAt: "2026-01-02" }],
    ["media-nobytes", { id: "media-nobytes", title: "Ghost", type: "media", author: "user-1", mediaType: "model",
      mimeType: "model/gltf-binary", storageRef: { artifactRef: null }, createdAt: "2026-01-03" }],
    ["upload-glb", { id: "upload-glb", title: "Up", ownerId: "user-1", machine: { kind: "binary_artifact", verifier: { format: "model/gltf-binary" } },
      meta: { type: "binary_artifact" }, artifact: { type: "model/gltf-binary", diskPath: "/b.glb" }, createdAt: "2026-01-01" }],
    ["saved-v", { id: "saved-v", title: "Saved", ownerId: "user-1", machine: { kind: "model", verifier: { format: "model/gltf-binary" } },
      meta: { type: "model", version: 3, parentDtuId: "media-model" }, artifact: { type: "model/gltf-binary", diskPath: "/c.glb" }, createdAt: "2026-01-04" }],
    ["media-img", { id: "media-img", title: "Tex", type: "media", author: "user-1", mediaType: "image",
      mimeType: "image/png", storageRef: { artifactRef: { diskPath: "/t.png", type: "image/png" } }, createdAt: "2026-01-02" }],
    ["upload-img", { id: "upload-img", title: "TexUp", ownerId: "user-1", machine: { kind: "artwork", verifier: { format: "image/jpeg" } },
      meta: { type: "artwork" }, artifact: { type: "image/jpeg", diskPath: "/t.jpg" }, createdAt: "2026-01-01" }],
    ["other", { id: "other", title: "Not mine", ownerId: "user-2", artifact: { type: "model/gltf-binary", diskPath: "/d.glb" }, meta: { type: "model" } }],
  ]) };
  const models = ownedItems(STATE, "user-1", "model");
  assert.deepEqual(models.map((m) => m.dtuId).sort(), ["media-model", "saved-v", "upload-glb"]);
  assert.equal(models.find((m) => m.dtuId === "media-model").url, "/api/media/media-model/stream");
  assert.equal(models.find((m) => m.dtuId === "saved-v").url, "/api/artifact/saved-v/stream");
  assert.equal(models.find((m) => m.dtuId === "saved-v").version, 3);
  const textures = ownedItems(STATE, "user-1", "texture");
  assert.deepEqual(textures.map((m) => m.dtuId).sort(), ["media-img", "upload-img"]);
  assert.equal(textures.find((m) => m.dtuId === "media-img").url, "/api/media/media-img/stream");
  assert.equal(textures.find((m) => m.dtuId === "upload-img").url, "/api/artifact/upload-img/stream");
});

test("inspectGlb refuses external URIs, malformed and over-budget models", () => {
  assert.equal(inspectGlb(glbBytes()).ok, true);
  const ext = glbWithJson({ asset: { version: "2.0" }, buffers: [{ uri: "https://evil.example/x.bin", byteLength: 4 }] });
  assert.equal(inspectGlb(ext).ok, false);
  assert.equal(inspectGlb(ext).error, "external_uri_refused");
  const extImg = glbWithJson({ asset: { version: "2.0" }, images: [{ uri: "texture.png" }] });
  assert.equal(inspectGlb(extImg).error, "external_uri_refused");
  const truncated = glbBytes().subarray(0, 16);
  assert.equal(inspectGlb(truncated).ok, false);
  const huge = glbWithJson({ asset: { version: "2.0" },
    accessors: [{ count: 30_000_000 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 0 }] }] });
  assert.equal(inspectGlb(huge).error, "too_many_triangles");
});

function aiDeps({ sparks = 100, fetchImpl, env = {} } = {}) {
  const p = parent(); p.artifact = { type: "model/gltf-binary" };
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER NOT NULL DEFAULT 0);
           CREATE TABLE sparks_ledger (id TEXT PRIMARY KEY, user_id TEXT, delta INTEGER, reason TEXT, world_id TEXT);
           INSERT INTO users (id, sparks) VALUES ('user-1', ${sparks});`);
  const deps = { ...fakeDeps(p), db,
    env: { MODEL_EDITOR_AI_ENDPOINT: "https://example.invalid/op", MODEL_EDITOR_AI_KEY: "k",
      MODEL_EDITOR_AI_CREDIT_COST: "2", ...env },
    fetch: fetchImpl };
  return { p, db, deps };
}
const aiReq = (headers = {}) => ({ user: { id: "user-1" }, params: { op: "remesh" },
  headers: { "x-parent-dtu-id": "dtu-parent", "x-confirm-credit-cost": "2", ...headers },
  [Symbol.asyncIterator]: async function* () { yield glbBytes(); } });
const okUpstream = async () => ({ ok: true, headers: { get: () => null },
  arrayBuffer: async () => { const b = glbBytes(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } });

test("AI: default finite cap, persisted ledger + balance debit only on success", async () => {
  const { db, deps } = aiDeps({ fetchImpl: okUpstream });
  assert.ok(aiConfig(deps.env).perUserCap > 0, "finite default cap");
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/ai/:op")(aiReq(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, `/api/artifact/${res.body.dtuId}/stream`);
  assert.equal(db.prepare("SELECT sparks FROM users WHERE id='user-1'").get().sparks, 98);
  const rows = db.prepare("SELECT * FROM model_editor_ai_usage").all();
  assert.equal(rows.length, 1); assert.equal(rows[0].status, "committed"); assert.equal(rows[0].credits, 2);
});

test("AI: upstream failure refunds — no usage, no debit", async () => {
  const { db, deps } = aiDeps({ fetchImpl: async () => ({ ok: false, status: 500, headers: { get: () => null } }) });
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/ai/:op")(aiReq(), res);
  assert.equal(res.statusCode, 502);
  assert.equal(db.prepare("SELECT sparks FROM users WHERE id='user-1'").get().sparks, 100);
  assert.equal(db.prepare("SELECT status FROM model_editor_ai_usage").get().status, "refunded");
});

test("AI: concurrent calls cannot overspend the cap", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const { db, deps } = aiDeps({ env: { MODEL_EDITOR_AI_PER_USER_CAP: "2" },
    fetchImpl: async () => { await gate; return okUpstream(); } });
  const routes = harness(deps);
  const handler = routes.get("POST /api/model-editor/ai/:op");
  const r1 = fakeRes(); const r2 = fakeRes();
  const p1 = handler(aiReq(), r1); const p2 = handler(aiReq(), r2);
  await new Promise((r) => setTimeout(r, 50));
  release();
  await Promise.all([p1, p2]);
  assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 429]);
  assert.equal(db.prepare("SELECT sparks FROM users WHERE id='user-1'").get().sparks, 98);
});

test("AI: insufficient balance refused before upstream; capabilities need auth", async () => {
  let calls = 0;
  const { deps } = aiDeps({ sparks: 1, fetchImpl: async () => { calls += 1; return okUpstream(); } });
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/ai/:op")(aiReq(), res);
  assert.equal(res.statusCode, 402); assert.equal(calls, 0);
  const capRes = fakeRes();
  await routes.get("GET /api/model-editor/capabilities")({ user: null, headers: {} }, capRes);
  assert.equal(capRes.statusCode, 401);
});

test("save route rejects non-model parent and unowned declared source, malformed GLB is 4xx generic", async () => {
  const img = { id: "img1", title: "Pic", ownerId: "user-1", artifact: { type: "image/png" }, meta: { type: "artwork" }, lineage: { parents: [], children: [] } };
  const deps = fakeDeps(img);
  const routes = harness(deps);
  const mkReq = (headers, body) => ({ user: { id: "user-1" }, headers,
    [Symbol.asyncIterator]: async function* () { yield body; } });
  const r1 = fakeRes();
  await routes.get("POST /api/model-editor/save-version")(mkReq({ "x-parent-dtu-id": "img1" }, glbBytes()), r1);
  assert.equal(r1.statusCode, 422);
  const p = parent(); p.artifact = { type: "model/gltf-binary" };
  deps.STATE.dtus.set(p.id, p);
  const r2 = fakeRes();
  await routes.get("POST /api/model-editor/save-version")(
    mkReq({ "x-parent-dtu-id": "dtu-parent", "x-merged-source-ids": "not-owned-id" }, glbBytes()), r2);
  assert.equal(r2.statusCode, 404);
  const r3 = fakeRes();
  await routes.get("POST /api/model-editor/save-version")(
    mkReq({ "x-parent-dtu-id": "dtu-parent" }, glbWithJson({ asset: { version: "2.0" }, buffers: [{ uri: "http://x/y.bin", byteLength: 1 }] })), r3);
  assert.equal(r3.statusCode, 400);
  assert.ok(!/evil|http:\/\//.test(JSON.stringify(r3.body)));
});

test("artifact upload mime allowlist accepts GLB with glTF magic, rejects fakes", async () => {
  const { validateMimeType } = await import("../lib/upload-mime.js");
  assert.equal(validateMimeType("model/gltf-binary", glbBytes()).ok, true);
  assert.equal(validateMimeType("model/gltf-binary", Buffer.from("not a glb at all")).ok, false);
});

// ── Cure2 pins (re-audit send-back) ──────────────────────────────────────
import { isModelRecord, isTextureRecord } from "../lib/model-editor-routes.js";

const glbRecord = (id, extra = {}) => ({
  id, title: id, ownerId: "user-1",
  artifact: { type: "model/gltf-binary", diskPath: "/x.glb" },
  meta: { ownerId: "user-1", version: 1, license_class: "tradeable" },
  lineage: { parents: [], children: [] }, ...extra,
});
const pngRecord = (id, extra = {}) => ({
  id, title: id, ownerId: "user-1",
  artifact: { type: "image/png", diskPath: "/x.png" },
  meta: { ownerId: "user-1", license_class: "blocked_pending" },
  lineage: { parents: [], children: [] }, ...extra,
});
const saveReq = (headers) => ({ user: { id: "user-1" }, headers,
  [Symbol.asyncIterator]: async function* () { yield glbBytes(); } });

test("cure2: >64 declared sources rejected 4xx, never truncated (licence laundering)", async () => {
  const p = glbRecord("p1");
  const deps = fakeDeps(p);
  // 64 tradeable merged sources + a 65th blocked one: truncating the
  // list would drop the blocked class from the saved record.
  const ids = [];
  for (let i = 0; i < 64; i++) { const r = glbRecord(`m${i}`); deps.STATE.dtus.set(r.id, r); ids.push(r.id); }
  const blocked = glbRecord("m-blocked", { meta: { license_class: "blocked_pending" } });
  deps.STATE.dtus.set(blocked.id, blocked);
  const routes = harness(deps);
  const handler = routes.get("POST /api/model-editor/save-version");
  const res = fakeRes();
  await handler(saveReq({ "x-parent-dtu-id": "p1",
    "x-merged-source-ids": [...ids, "m-blocked"].join(",") }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "too_many_sources");
  assert.equal(deps.STATE.dtus.size, 66, "nothing saved");
  // Texture list over the cap is rejected the same way.
  const texIds = Array.from({ length: 65 }, (_, i) => `t${i}`).join(",");
  const res2 = fakeRes();
  await handler(saveReq({ "x-parent-dtu-id": "p1", "x-texture-source-ids": texIds }), res2);
  assert.equal(res2.statusCode, 400);
  assert.equal(res2.body.error, "too_many_sources");
  // Exactly 64 is accepted and every source bounds the licence class.
  const res3 = fakeRes();
  await handler(saveReq({ "x-parent-dtu-id": "p1",
    "x-merged-source-ids": [...ids.slice(0, 63), "m-blocked"].join(",") }), res3);
  assert.equal(res3.statusCode, 200);
  assert.equal(res3.body.licenseClass, "blocked_pending");
});

test("cure2: kind checks — GLB mime verified, merged=model, texture=image, no PNG/gltf+json parent or picker", async () => {
  const pngAsModel = pngRecord("png-model", { meta: { type: "model", license_class: "tradeable" } });
  const gltfJson = { id: "json-model", title: "J", ownerId: "user-1", type: "media",
    mediaType: "model", mimeType: "model/gltf+json",
    storageRef: { artifactRef: { diskPath: "/x.gltf", type: "model/gltf+json" } },
    meta: {}, lineage: { parents: [], children: [] } };
  assert.equal(isModelRecord(pngAsModel), false);
  assert.equal(isModelRecord(gltfJson), false);
  assert.equal(isModelRecord(glbRecord("g1")), true);
  assert.equal(isTextureRecord(pngRecord("t1")), true);
  assert.equal(isTextureRecord(glbRecord("g1")), false);

  const p = glbRecord("p1");
  const deps = fakeDeps(p);
  for (const r of [pngAsModel, gltfJson, pngRecord("tex1")]) deps.STATE.dtus.set(r.id, r);
  // Pickers: no dead gltf+json / PNG entries in the model list.
  assert.deepEqual(ownedItems(deps.STATE, "user-1", "model").map((m) => m.dtuId), ["p1"]);
  const routes = harness(deps);
  const handler = routes.get("POST /api/model-editor/save-version");
  for (const [headers, status, error] of [
    [{ "x-parent-dtu-id": "png-model" }, 422, "parent_not_model"],
    [{ "x-parent-dtu-id": "json-model" }, 422, "parent_not_model"],
    [{ "x-parent-dtu-id": "p1", "x-merged-source-ids": "tex1" }, 422, "source_kind_mismatch"],
    [{ "x-parent-dtu-id": "p1", "x-texture-source-ids": "p1" }, 422, "source_kind_mismatch"],
  ]) {
    const res = fakeRes();
    await handler(saveReq(headers), res);
    assert.equal(res.statusCode, status, JSON.stringify(headers));
    assert.equal(res.body.error, error);
  }
  const ok = fakeRes();
  await handler(saveReq({ "x-parent-dtu-id": "p1", "x-texture-source-ids": "tex1" }), ok);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.licenseClass, "blocked_pending", "texture source licence bounds the save");
});

test("cure2: inspectGlb strip/fan count-2, negative/non-integer counts rejected, instancing + points/lines refused", () => {
  const prim = (mode, count) => glbWithJson({ asset: { version: "2.0" },
    accessors: [{ count }],
    meshes: [{ primitives: [{ mode, attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(prim(5, 102)).triangles, 100); // strip: count-2
  assert.equal(inspectGlb(prim(6, 12)).triangles, 10); // fan: count-2
  assert.equal(inspectGlb(prim(5, 5_000_003)).error, "too_many_triangles");
  assert.equal(inspectGlb(prim(4, -3)).ok, false);
  assert.equal(inspectGlb(prim(4, 3.5)).ok, false);
  assert.equal(inspectGlb(prim(5, -1)).ok, false);
  assert.equal(inspectGlb(prim(7, 9)).ok, false);
  assert.equal(inspectGlb(prim(0, 9)).error, "unsupported_primitive_mode"); // points
  assert.equal(inspectGlb(prim(1, 9)).error, "unsupported_primitive_mode"); // lines
  const instanced = glbWithJson({ asset: { version: "2.0" },
    extensionsUsed: ["EXT_mesh_gpu_instancing"],
    nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 0 } } } }],
    accessors: [{ count: 3 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(instanced).error, "instancing_not_supported");
  assert.equal(inspectGlb(instanced).status, 422);
});

test("cure2: AI timeout stays armed through trickling body — refund, no held reservation", async () => {
  const trickle = async (url, opts) => ({
    ok: true,
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: () => new Promise((resolve, reject) => {
          // One chunk, then silence until the abort signal fires.
          if (!trickle.sent) { trickle.sent = true; resolve({ done: false, value: new Uint8Array([1, 2, 3]) }); return; }
          opts.signal.addEventListener("abort", () => {
            const err = new Error("aborted"); err.name = "AbortError"; reject(err);
          }, { once: true });
        }),
        cancel: async () => {},
      }),
    },
  });
  const { db, deps } = aiDeps({ fetchImpl: trickle, env: { MODEL_EDITOR_AI_TIMEOUT_MS: "1000" } });
  const routes = harness(deps);
  const res = fakeRes();
  const started = Date.now();
  await routes.get("POST /api/model-editor/ai/:op")(aiReq(), res);
  assert.ok(Date.now() - started < 5000, "deadline fired instead of hanging on the trickle");
  assert.equal(res.statusCode, 504);
  assert.equal(res.body.error, "upstream_timeout");
  assert.equal(db.prepare("SELECT sparks FROM users WHERE id='user-1'").get().sparks, 100, "refunded");
  assert.equal(db.prepare("SELECT status FROM model_editor_ai_usage").get().status, "refunded");
});

test("cure2: AI timeout during save refunds the reservation", async () => {
  const { db, deps } = aiDeps({ fetchImpl: okUpstream, env: { MODEL_EDITOR_AI_TIMEOUT_MS: "1000" } });
  deps.normalizeGlb = () => new Promise(() => {}); // save hangs
  const routes = harness(deps);
  const res = fakeRes();
  const started = Date.now();
  await routes.get("POST /api/model-editor/ai/:op")(aiReq(), res);
  assert.ok(Date.now() - started < 5000, "deadline fired instead of hanging on the save");
  assert.equal(res.statusCode, 504);
  assert.equal(db.prepare("SELECT sparks FROM users WHERE id='user-1'").get().sparks, 100, "refunded");
  assert.equal(db.prepare("SELECT status FROM model_editor_ai_usage").get().status, "refunded");
});
