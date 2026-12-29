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
  const p = { id: "p1", title: "Free", ownerId: "user-1", artifact: { type: "model/gltf-binary", diskPath: "/fixture.glb" },
    meta: { version: 1, license_class: "tradeable", source: "concord" }, lineage: { parents: [], children: [] } };
  const blocked = { id: "s1", title: "Blocked", ownerId: "user-1", artifact: { type: "model/gltf-binary", diskPath: "/fixture.glb" },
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
  const p = { id: "p1", title: "Free", ownerId: "user-1", artifact: { type: "model/gltf-binary", diskPath: "/fixture.glb" },
    meta: { version: 1, license_class: "tradeable", source: "concord" }, lineage: { parents: [], children: [] } };
  const deps = fakeDeps(p);
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, localImport: true, glbBytes: glbBytes() });
  const saved = deps.STATE.dtus.get(result.dtuId);
  assert.equal(result.licenseClass, "unknown");
  assert.equal(saved.meta.license_class, "unknown");
  assert.equal(classifyProvenance(saved).licenseClass, "unknown");
});

test("lineage: version is server-derived monotonic, client spoof ignored, children updated", async () => {
  const p = parent(); p.artifact = { type: "model/gltf-binary", diskPath: "/fixture.glb" };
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
  const p = parent(); p.artifact = { type: "model/gltf-binary", diskPath: "/fixture.glb" };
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
  const p = parent(); p.artifact = { type: "model/gltf-binary", diskPath: "/fixture.glb" };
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
  const { p, db, deps } = aiDeps({ fetchImpl: okUpstream, env: { MODEL_EDITOR_AI_TIMEOUT_MS: "1000" } });
  let releaseStore;
  deps.storeArtifact = (id, bytes, mime, filename) => new Promise((resolve) => {
    releaseStore = () => resolve({ type: mime, sizeBytes: bytes.length, hash: `sha256:${id}`, filename });
  }); // save hangs in storage
  const routes = harness(deps);
  const res = fakeRes();
  const started = Date.now();
  await routes.get("POST /api/model-editor/ai/:op")(aiReq(), res);
  assert.ok(Date.now() - started < 5000, "deadline fired instead of hanging on the save");
  assert.equal(res.statusCode, 504);
  assert.equal(db.prepare("SELECT sparks FROM users WHERE id='user-1'").get().sparks, 100, "refunded");
  assert.equal(db.prepare("SELECT status FROM model_editor_ai_usage").get().status, "refunded");
  // The abandoned save finishing later must not insert after the refund.
  releaseStore();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(deps.STATE.dtus.size, 1, "no post-refund insert");
  assert.deepEqual(p.lineage.children, [], "no post-refund lineage");
});

// ── Cure3 pins (re-audit send-back) ──────────────────────────────────────
import { getEventListeners } from "node:events";
import { decodeTitleHeader, hasBytes, normalizeGlbBytes, recordMime } from "../lib/model-editor-routes.js";

const webp1x1 = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 17, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x4c, 5, 0, 0, 0, 0x2f, 0, 0, 0, 0,
]);
const physicalGlb = (extra = {}, bin = Buffer.alloc(4)) => glbWithBin({
  asset: { version: "2.0" },
  extensionsUsed: ["KHR_materials_clearcoat", "KHR_materials_unlit", "KHR_texture_transform"],
  scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
  accessors: [{ count: 3 }],
  materials: [{ extensions: {
    KHR_materials_clearcoat: { clearcoatFactor: 0.8 },
    KHR_materials_unlit: {},
  } }],
  ...extra,
}, bin);

test("cure3 P1: normalize preserves KHR physical/unlit extensions verbatim (no WebP)", async () => {
  let normalizeCalls = 0;
  const strippingNormalize = async () => { normalizeCalls += 1; return { ok: true }; };
  const bytes = physicalGlb();
  const out = await normalizeGlbBytes(bytes, strippingNormalize);
  assert.equal(out.ok, true);
  assert.equal(normalizeCalls, 0, "core re-write would strip the extensions; it must not run");
  assert.ok(out.bytes.equals(bytes), "stored bytes are the authored bytes");
  const json = JSON.parse(out.bytes.subarray(20, 20 + out.bytes.readUInt32LE(12)).toString());
  assert.deepEqual(json.extensionsUsed,
    ["KHR_materials_clearcoat", "KHR_materials_unlit", "KHR_texture_transform"]);
  assert.equal(json.materials[0].extensions.KHR_materials_clearcoat.clearcoatFactor, 0.8);
  // And through a full save, the stored record's bytes keep them.
  const p = glbRecord("p1");
  const deps = fakeDeps(p);
  let stored = null;
  deps.storeArtifact = async (id, b, mime, filename) => {
    stored = b;
    return { type: mime, sizeBytes: b.length, hash: `sha256:${id}`, filename };
  };
  deps.normalizeGlb = strippingNormalize;
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, glbBytes: bytes });
  assert.equal(result.ok, true);
  assert.ok(stored.includes("KHR_materials_unlit"));
});

test("cure3 P1: WebP + other extensions is an honest refusal; WebP alone converts; required refused", async () => {
  const webpPhysical = physicalGlb({
    extensionsUsed: ["EXT_texture_webp", "KHR_materials_clearcoat"],
    buffers: [{ byteLength: webp1x1.length }],
    bufferViews: [{ buffer: 0, byteLength: webp1x1.length }],
    images: [{ mimeType: "image/webp", bufferView: 0 }],
    textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }],
  }, webp1x1);
  const refused = await normalizeGlbBytes(webpPhysical, async () => ({ ok: true }));
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "unsupported_extension_with_webp");

  const webpOnly = glbWithBin({
    asset: { version: "2.0" }, extensionsUsed: ["EXT_texture_webp"],
    buffers: [{ byteLength: webp1x1.length }],
    bufferViews: [{ buffer: 0, byteLength: webp1x1.length }],
    images: [{ mimeType: "image/webp", bufferView: 0 }],
    textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }],
  }, webp1x1);
  let calls = 0;
  const converted = await normalizeGlbBytes(webpOnly, async (src, dest) => {
    calls += 1;
    const fs = await import("fs");
    await fs.promises.copyFile(src, dest);
    return { ok: true };
  });
  assert.equal(converted.ok, true);
  assert.equal(calls, 1, "WebP-only still goes through conversion");

  const required = physicalGlb({ extensionsRequired: ["KHR_materials_clearcoat"] });
  const reqOut = await normalizeGlbBytes(required, async () => ({ ok: true }));
  assert.equal(reqOut.ok, false);
  assert.equal(reqOut.reason, "unsupported_required_extension");

  // Save route surfaces the refusal as a 422 code, nothing stored.
  const p = glbRecord("p1");
  const deps = fakeDeps(p);
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/save-version")(
    { user: { id: "user-1" }, headers: { "x-parent-dtu-id": "p1" },
      [Symbol.asyncIterator]: async function* () { yield webpPhysical; } }, res);
  assert.equal(res.statusCode, 422);
  assert.equal(res.body.error, "unsupported_extension_with_webp");
  assert.equal(deps.STATE.dtus.size, 1);
});

test("cure3 P1: triangle budget counts node multiplicity (shared mesh, reused subtree, cycle)", () => {
  const shared = glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 0 }],
    accessors: [{ count: 9 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(shared).triangles, 6, "3-triangle mesh on 2 nodes = 6");
  const reusedSubtree = glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ children: [2] }, { children: [2] }, { mesh: 0 }],
    accessors: [{ count: 9 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(reusedSubtree).triangles, 6);
  const overByMultiplicity = glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 0 }],
    accessors: [{ count: 9_000_000 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(overByMultiplicity).error, "too_many_triangles",
    "3M triangles x2 nodes busts the 5M budget");
  const cyclic = glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }],
    nodes: [{ children: [1] }, { children: [0] }],
    accessors: [{ count: 3 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(cyclic).ok, false);
  assert.equal(inspectGlb(cyclic).status, 400);
});

test("cure3 P2: abort listeners are cleaned up after a multi-chunk upstream body", async () => {
  let capturedSignal = null;
  const chunked = async (url, opts) => {
    capturedSignal = opts.signal;
    const full = glbBytes();
    let sent = 0;
    return { ok: true, headers: { get: () => null },
      body: { getReader: () => ({
        read: async () => {
          if (sent >= 8) return { done: true };
          const slice = full.subarray(
            Math.floor((full.length / 8) * sent),
            sent === 7 ? full.length : Math.floor((full.length / 8) * (sent + 1)));
          sent += 1;
          return { done: false, value: new Uint8Array(slice) };
        },
        cancel: async () => {},
      }) } };
  };
  const { deps } = aiDeps({ fetchImpl: chunked });
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/ai/:op")(aiReq(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(getEventListeners(capturedSignal, "abort").length, 0,
    "no per-chunk abort listener leaks");
});

test("cure3 P2: kind/hasBytes/mime consistency across picker, parent and sources", async () => {
  const hashOnly = { id: "hash-only", title: "H", ownerId: "user-1",
    artifact: { type: "model/gltf-binary", hash: "sha256:abc" },
    meta: { license_class: "tradeable" }, lineage: { parents: [], children: [] } };
  const mimeDisagree = { id: "disagree", title: "D", ownerId: "user-1",
    mimeType: "image/png",
    artifact: { type: "model/gltf-binary", diskPath: "/x.glb" },
    meta: { license_class: "tradeable" }, lineage: { parents: [], children: [] } };
  const mediaDisagree = { id: "media-disagree", title: "M", type: "media", author: "user-1",
    mediaType: "model", mimeType: "model/gltf-binary",
    storageRef: { artifactRef: { diskPath: "/x.png", type: "image/png" } },
    meta: {}, lineage: { parents: [], children: [] } };
  assert.equal(hasBytes(hashOnly), false, "hash alone streams nothing");
  assert.equal(recordMime(mimeDisagree), "");
  assert.equal(isModelRecord(mimeDisagree), false);
  assert.equal(isTextureRecord(mimeDisagree), false);
  assert.equal(isModelRecord(mediaDisagree), false);

  const p = glbRecord("p1");
  const deps = fakeDeps(p);
  for (const r of [hashOnly, mimeDisagree, mediaDisagree]) deps.STATE.dtus.set(r.id, r);
  assert.deepEqual(ownedItems(deps.STATE, "user-1", "model").map((m) => m.dtuId), ["p1"],
    "picker excludes hash-only and mime-disagreeing records");
  const routes = harness(deps);
  const handler = routes.get("POST /api/model-editor/save-version");
  for (const [headers, error] of [
    [{ "x-parent-dtu-id": "hash-only" }, "parent_no_bytes"],
    [{ "x-parent-dtu-id": "disagree" }, "parent_not_model"],
    [{ "x-parent-dtu-id": "p1", "x-merged-source-ids": "hash-only" }, "source_no_bytes"],
    [{ "x-parent-dtu-id": "p1", "x-texture-source-ids": "disagree" }, "source_kind_mismatch"],
  ]) {
    const res = fakeRes();
    await handler(saveReq(headers), res);
    assert.equal(res.statusCode, 422, JSON.stringify(headers));
    assert.equal(res.body.error, error);
  }
  assert.equal(deps.STATE.dtus.size, 4, "nothing saved");
});

test("cure3 P2: creative label in meta.labels classifies (gate sees the saved label)", async () => {
  const creativeLabel = "Concordia design via ConKay — game item, not a real-world plan.";
  assert.equal(classifyProvenance({
    meta: { design_origin: "conkay_creative", label: "some other label", labels: [creativeLabel] },
  }).hasCreativeLabel, true);
  // A creative parent carrying another label first: the saved record's
  // meta.labels must still satisfy the gate.
  const p = { id: "creative1", title: "Design", ownerId: "user-1", domain: "general",
    artifact: { type: "model/gltf-binary", diskPath: "/x.glb" },
    meta: { ownerId: "user-1", version: 1, license_class: "tradeable",
      design_origin: "conkay_creative", label: "my label", labels: ["my label"] },
    lineage: { parents: [], children: [] } };
  const deps = fakeDeps(p);
  const result = await saveModelVersion({ deps, userId: "user-1", parent: p, glbBytes: glbBytes() });
  const saved = deps.STATE.dtus.get(result.dtuId);
  assert.ok(saved.meta.labels.includes(creativeLabel));
  assert.equal(classifyProvenance(saved).hasCreativeLabel, true);
  assert.equal(marketplaceLicenseDenial(saved, { enabled: true }), null,
    "tradeable creative with label in meta.labels is not refused");
});

test("cure3 P3: malformed GLB types are 4xx generic, never 500", async () => {
  const malformedJsons = [
    [], "glb", 42,
    { asset: "2.0" },
    { asset: { version: 2 } },
    { asset: { version: "2.0" }, buffers: {} },
    { asset: { version: "2.0" }, images: [null] },
    { asset: { version: "2.0" }, buffers: [{ uri: 42 }] },
    { asset: { version: "2.0" }, accessors: "x" },
    { asset: { version: "2.0" }, accessors: [{ count: "9" }] },
    { asset: { version: "2.0" }, meshes: {} },
    { asset: { version: "2.0" }, meshes: [{ primitives: "x" }] },
    { asset: { version: "2.0" }, meshes: [{ primitives: [{ attributes: [] }] }] },
    { asset: { version: "2.0" }, nodes: "x" },
    { asset: { version: "2.0" }, scenes: [{ nodes: "x" }] },
    { asset: { version: "2.0" }, scenes: [{ nodes: [9] }], nodes: [] },
    { asset: { version: "2.0" }, extensionsUsed: "KHR_materials_unlit" },
    { asset: { version: "2.0" }, extensionsRequired: [42] },
  ];
  for (const json of malformedJsons) {
    const out = inspectGlb(glbWithJson(json));
    assert.equal(out.ok, false, JSON.stringify(json));
    assert.ok(out.status >= 400 && out.status < 500, `4xx for ${JSON.stringify(json)}`);
  }
  const p = glbRecord("p1");
  const deps = fakeDeps(p);
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/save-version")(
    { user: { id: "user-1" }, headers: { "x-parent-dtu-id": "p1" },
      [Symbol.asyncIterator]: async function* () {
        yield glbWithJson({ asset: { version: "2.0" }, meshes: {} });
      } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "invalid_glb");
  // Normalize throwing on a WebP payload is also generic 4xx.
  const webpOnly = glbWithBin({ asset: { version: "2.0" },
    extensionsUsed: ["EXT_texture_webp"],
    buffers: [{ byteLength: webp1x1.length }],
    bufferViews: [{ buffer: 0, byteLength: webp1x1.length }],
    images: [{ mimeType: "image/webp", bufferView: 0 }] }, webp1x1);
  deps.normalizeGlb = async () => { throw new Error("parser secret internals"); };
  const res2 = fakeRes();
  await harness(deps).get("POST /api/model-editor/save-version")(
    { user: { id: "user-1" }, headers: { "x-parent-dtu-id": "p1" },
      [Symbol.asyncIterator]: async function* () { yield webpOnly; } }, res2);
  assert.equal(res2.statusCode, 422);
  assert.equal(res2.body.error, "invalid_glb");
  assert.ok(!JSON.stringify(res2.body).includes("secret"));
});

test("cure3 P3: unicode title survives the percent-encoded header round-trip", async () => {
  assert.equal(decodeTitleHeader(encodeURIComponent("椅子 🪑 café")), "椅子 🪑 café");
  assert.equal(decodeTitleHeader("plain title"), "plain title");
  assert.equal(decodeTitleHeader("%E0%A4%A"), "%E0%A4%A", "malformed encoding falls back raw");
  const p = glbRecord("p1");
  const deps = fakeDeps(p);
  const routes = harness(deps);
  const res = fakeRes();
  await routes.get("POST /api/model-editor/save-version")(
    { user: { id: "user-1" },
      headers: { "x-parent-dtu-id": "p1", "x-title": encodeURIComponent("椅子 🪑 café") },
      [Symbol.asyncIterator]: async function* () { yield glbBytes(); } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(deps.STATE.dtus.get(res.body.dtuId).title, "椅子 🪑 café");
});

// ── Cure4 pins (re-audit 3 send-back) ────────────────────────────────────
function glbWithBin(json, bin) {
  const raw = Buffer.from(JSON.stringify(json));
  const jpad = (4 - (raw.length % 4)) % 4;
  const bpad = (4 - (bin.length % 4)) % 4;
  const jsonChunk = Buffer.concat([raw, Buffer.alloc(jpad, 0x20)]);
  const binChunk = Buffer.concat([bin, Buffer.alloc(bpad)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  header.writeUInt32LE(jsonChunk.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonChunk, binHeader, binChunk]);
}
const cure4Base = () => ({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }], buffers: [{ byteLength: 36 }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });

test("cure4: deep node chain is a clean 4xx, never a stack crash", () => {
  const depth = 20_000;
  const deep = glbWithJson({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }],
    nodes: Array.from({ length: depth }, (_, i) =>
      (i + 1 < depth ? { children: [i + 1] } : { mesh: 0 })),
    accessors: [{ count: 3 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  const out = inspectGlb(deep);
  assert.equal(out.ok, false);
  assert.equal(out.error, "model_too_deeply_nested");
  assert.ok(out.status >= 400 && out.status < 500);
  const okDepth = 200;
  const shallow = glbWithJson({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }],
    nodes: Array.from({ length: okDepth }, (_, i) =>
      (i + 1 < okDepth ? { children: [i + 1] } : { mesh: 0 })),
    accessors: [{ count: 3 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(shallow).ok, true);
});

test("cure4: corrupt GLB structure is rejected cleanly (framing, buffers, refs)", () => {
  const bin = Buffer.alloc(36);
  assert.equal(inspectGlb(glbWithBin(cure4Base(), bin)).ok, true);
  const good = glbWithBin(cure4Base(), bin);
  const trailing = Buffer.concat([good, Buffer.alloc(4)]);
  trailing.writeUInt32LE(trailing.length, 8);
  const badBinType = Buffer.from(good);
  badBinType.writeUInt32LE(0x12345678, 20 + good.readUInt32LE(12) + 4);
  const truncatedBin = Buffer.from(good);
  truncatedBin.writeUInt32LE(4096, 20 + good.readUInt32LE(12));
  for (const buf of [trailing, badBinType, truncatedBin, glbWithJson(cure4Base())]) {
    const out = inspectGlb(buf);
    assert.equal(out.ok, false);
    assert.equal(out.error, "invalid_glb");
    assert.equal(out.status, 400);
  }
  const cases = [
    { ...cure4Base(), buffers: [{ byteLength: 4096 }] },
    { ...cure4Base(), bufferViews: [{ buffer: 0, byteOffset: 32, byteLength: 36 }] },
    { ...cure4Base(), bufferViews: [{ buffer: 7, byteLength: 36 }] },
    { ...cure4Base(), accessors: [{ bufferView: 9, componentType: 5126, count: 3, type: "VEC3" }] },
    { ...cure4Base(), accessors: [{ bufferView: 0, componentType: 5126, count: 300, type: "VEC3" }] },
    { ...cure4Base(), accessors: [{ bufferView: 0, componentType: 9999, count: 3, type: "VEC3" }] },
    { ...cure4Base(), accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC9" }] },
    { ...cure4Base(), buffers: [{ uri: "data:application/octet-stream;base64,!!!nope!!!", byteLength: 4 }] },
    { ...cure4Base(), meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 3 }] }] },
    { ...cure4Base(), meshes: [{ primitives: [{ attributes: {} }] }] },
    { ...cure4Base(), textures: [{ source: 4 }] },
    { ...cure4Base(), samplers: [{ magFilter: 1234 }] },
    { ...cure4Base(), images: [{ bufferView: 8, mimeType: "image/png" }] },
    { ...cure4Base(), materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 5 } } }] },
    { ...cure4Base(), nodes: [{ mesh: 0, translation: ["x", 0, 0] }] },
    { ...cure4Base(), nodes: [{ mesh: 0, skin: 2 }] },
    { ...cure4Base(), extensionsRequired: ["KHR_unknown_thing"] },
  ];
  for (const json of cases) {
    const out = inspectGlb(glbWithBin(json, bin));
    assert.equal(out.ok, false, JSON.stringify(json));
    assert.ok(out.status >= 400 && out.status < 500, JSON.stringify(json));
  }
});

// ── Cure5 pins (zero-filled / sparse accessor allocation) ────────────────
test("cure5: zero-filled accessor allocation is budget-bounded, not triangle-counted", () => {
  const zeroFilled = (posCount) => glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    accessors: [
      { componentType: 5126, count: posCount, type: "VEC3" },
      { componentType: 5125, count: 3, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] });
  // 1 triangle by indices, but the loader zero-fills 5M/50M positions.
  for (const posCount of [5_000_000, 50_000_000]) {
    const out = inspectGlb(zeroFilled(posCount));
    assert.equal(out.ok, false, `posCount=${posCount}`);
    assert.equal(out.error, "too_many_accessor_elements", `posCount=${posCount}`);
    assert.equal(out.status, 413, `posCount=${posCount}`);
  }
  // Small zero-filled accessors stay legal, and a just-under-budget
  // declared accessor still passes (budget is a bound, not a ban).
  assert.equal(inspectGlb(zeroFilled(3)).ok, true);
  assert.equal(inspectGlb(zeroFilled(3)).triangles, 1);
  assert.equal(inspectGlb(zeroFilled(3_999_999)).ok, true);
  // Every accessor counts, including one no mesh references.
  const orphan = glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    accessors: [
      { componentType: 5126, count: 3, type: "VEC3" },
      { componentType: 5126, count: 5_000_000, type: "VEC3" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(orphan).error, "too_many_accessor_elements");
  // The element budget also binds small-component accessors whose
  // declared bytes are modest (scalar count drives later conversion).
  const smallComponents = glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    accessors: [
      { componentType: 5126, count: 3, type: "VEC3" },
      { componentType: 5121, count: 17_000_000, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(smallComponents).error, "too_many_accessor_elements");
  // Aliased accessors over one small bufferView sum toward the budget:
  // each fits the view, together they declare over-budget elements.
  const aliased = { asset: { version: "2.0" }, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }], buffers: [{ byteLength: 49152 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 49152 }],
    accessors: Array.from({ length: 1025 }, () =>
      ({ bufferView: 0, componentType: 5126, count: 4096, type: "VEC3" })),
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] };
  const aliasedOut = inspectGlb(glbWithBin(aliased, Buffer.alloc(49152)));
  assert.equal(aliasedOut.ok, false);
  assert.equal(aliasedOut.error, "too_many_accessor_elements");
});

function sparseGlb({ accessorCount = 3, sparseCount = 1, indicesBytes = 4,
  valuesBytes = 12, indicesComponentType = 5121,
  indicesByteOffset = 0, valuesByteOffset = 0, firstIndexValue = 0 } = {}) {
  const total = indicesBytes + valuesBytes;
  const json = { asset: { version: "2.0" }, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }], buffers: [{ byteLength: total }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: indicesBytes },
      { buffer: 0, byteOffset: indicesBytes, byteLength: valuesBytes },
    ],
    accessors: [{ componentType: 5126, count: accessorCount, type: "VEC3",
      sparse: { count: sparseCount,
        indices: { bufferView: 0, byteOffset: indicesByteOffset,
          componentType: indicesComponentType },
        values: { bufferView: 1, byteOffset: valuesByteOffset } } },
    { componentType: 5125, count: 3, type: "SCALAR" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] };
  const bin = Buffer.alloc(total);
  bin[indicesByteOffset] = firstIndexValue;
  return glbWithBin(json, bin);
}

test("cure5: sparse.count is capacity-checked against indices and values views", () => {
  // A well-formed sparse accessor (zero-filled base + 1 override) passes.
  assert.equal(inspectGlb(sparseGlb()).ok, true);
  const cases = [
    // Auditor shape: 50M sparse overrides over tiny views.
    sparseGlb({ accessorCount: 50_000_000, sparseCount: 50_000_000 }),
    // Values view too small: 2 VEC3-float overrides need 24 bytes.
    sparseGlb({ accessorCount: 3, sparseCount: 2, indicesBytes: 4, valuesBytes: 12 }),
    // Indices view too small: 2 uint32 indices need 8 bytes.
    sparseGlb({ accessorCount: 3, sparseCount: 2, indicesBytes: 4,
      valuesBytes: 24, indicesComponentType: 5125 }),
    // byteOffset pushes the sparse data past the end of its view.
    sparseGlb({ indicesByteOffset: 4 }),
    sparseGlb({ valuesByteOffset: 12 }),
    // More overrides than the accessor has elements.
    sparseGlb({ accessorCount: 3, sparseCount: 4, indicesBytes: 4, valuesBytes: 48 }),
    // Sparse indices componentType must be an unsigned integer type.
    sparseGlb({ indicesComponentType: 5126 }),
    // Override position outside the accessor's element range.
    sparseGlb({ firstIndexValue: 3 }),
  ];
  for (const buf of cases) {
    const out = inspectGlb(buf);
    assert.equal(out.ok, false);
    assert.equal(out.error, "invalid_glb");
    assert.equal(out.status, 400);
  }
});

test("cure5: index values, POSITION shape and dangling scene are validated", () => {
  const indexed = (values) => {
    const bin = Buffer.alloc(48);
    values.forEach((v, i) => bin.writeUInt32LE(v, 36 + i * 4));
    return glbWithBin({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }], buffers: [{ byteLength: 48 }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 12 },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
        { bufferView: 1, componentType: 5125, count: 3, type: "SCALAR" },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] }, bin);
  };
  assert.equal(inspectGlb(indexed([0, 1, 2])).ok, true);
  assert.equal(inspectGlb(indexed([0, 1, 3])).error, "invalid_glb");
  // Zero-filled indices are all zero: out of range when there are no
  // positions to reference.
  const noPositions = glbWithJson({ asset: { version: "2.0" },
    accessors: [
      { componentType: 5126, count: 0, type: "VEC3" },
      { componentType: 5125, count: 3, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] });
  assert.equal(inspectGlb(noPositions).error, "invalid_glb");
  // POSITION must be VEC3; componentType float or a quantized integer.
  const posShape = (accessor) => glbWithJson({ asset: { version: "2.0" },
    accessors: [accessor],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(posShape(
    { componentType: 5126, count: 3, type: "VEC4" })).error, "invalid_glb");
  assert.equal(inspectGlb(posShape(
    { componentType: 5125, count: 3, type: "VEC3" })).error, "invalid_glb");
  assert.equal(inspectGlb(posShape(
    { componentType: 5122, count: 3, type: "VEC3" })).ok, true);
  // Unaligned accessor offset, and a count-0 offset past its view.
  const unaligned = { ...cure4Base(),
    accessors: [{ bufferView: 0, byteOffset: 2, componentType: 5126, count: 3, type: "VEC3" }] };
  assert.equal(inspectGlb(glbWithBin(unaligned, Buffer.alloc(36))).error, "invalid_glb");
  const emptyPastView = { ...cure4Base(),
    accessors: [{ bufferView: 0, byteOffset: 999, componentType: 5126, count: 0, type: "VEC3" }] };
  assert.equal(inspectGlb(glbWithBin(emptyPastView, Buffer.alloc(36))).error, "invalid_glb");
  // A scene index with no scenes to reference is dangling.
  const dangling = glbWithJson({ asset: { version: "2.0" }, scene: 0,
    accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(dangling).error, "invalid_glb");
});

// ── Cure6 pins (prototype names, index rescan, image pixels) ────────────
test("cure6: prototype-chain accessor type/componentType cannot poison the budget", () => {
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    for (const poison of [
      { componentType: 5126, count: 1, type: name },
      { componentType: name, count: 1, type: "SCALAR" },
    ]) {
      const out = inspectGlb(glbWithJson({ asset: { version: "2.0" },
        scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
        accessors: [
          { componentType: 5126, count: 50_000_000, type: "VEC3" },
          { componentType: 5125, count: 3, type: "SCALAR" },
          poison,
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] }));
      assert.equal(out.ok, false, `${name}: ${JSON.stringify(poison)}`);
      assert.equal(out.error, "invalid_glb", `${name}: ${JSON.stringify(poison)}`);
      assert.equal(out.status, 400, `${name}: ${JSON.stringify(poison)}`);
    }
  }
});

test("cure6: cumulative index-value scans are budget-bounded across primitives", () => {
  const indexCount = 4_000_002;
  const accessors = [
    { bufferView: 0, componentType: 5121, count: indexCount, type: "SCALAR" },
  ];
  const meshes = [];
  for (let i = 0; i < 5; i += 1) {
    accessors.push({ componentType: 5126, count: 1000 - i, type: "VEC3" });
    meshes.push({ primitives: [{ attributes: { POSITION: i + 1 }, indices: 0 }] });
  }
  const out = inspectGlb(glbWithBin({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: indexCount }],
    bufferViews: [{ buffer: 0, byteLength: indexCount }],
    accessors, meshes }, Buffer.alloc(indexCount)));
  assert.equal(out.ok, false);
  assert.equal(out.error, "too_many_index_scan_elements");
  assert.equal(out.status, 413);
});

function pngHeader(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = 8; bytes[25] = 6;
  return bytes;
}
function jpegHeader(width, height) {
  const bytes = Buffer.alloc(2 + 18 + 19 + 2);
  let at = 0;
  bytes[at++] = 0xff; bytes[at++] = 0xd8; // SOI
  bytes[at++] = 0xff; bytes[at++] = 0xe0; // APP0
  bytes.writeUInt16BE(16, at); at += 16;
  bytes[at++] = 0xff; bytes[at++] = 0xc0; // SOF0
  bytes.writeUInt16BE(17, at); at += 2;
  bytes[at++] = 8;
  bytes.writeUInt16BE(height, at); at += 2;
  bytes.writeUInt16BE(width, at); at += 2;
  bytes[at++] = 3;
  at += 9;
  bytes[at++] = 0xff; bytes[at] = 0xd9; // EOI
  return bytes;
}
function webpVp8lHeader(width, height) {
  const bytes = Buffer.alloc(25);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8L", 12, "ascii");
  bytes.writeUInt32LE(5, 16);
  bytes[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  bytes.writeUInt32LE(bits >>> 0, 21);
  return bytes;
}
function webpVp8xHeader(width, height) {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8X", 12, "ascii");
  bytes.writeUInt32LE(10, 16);
  bytes.writeUIntLE(width - 1, 24, 3);
  bytes.writeUIntLE(height - 1, 27, 3);
  return bytes;
}
function webpVp8Header(width, height) {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8 ", 12, "ascii");
  bytes.writeUInt32LE(10, 16);
  bytes[23] = 0x9d; bytes[24] = 0x01; bytes[25] = 0x2a;
  bytes.writeUInt16LE(width & 0x3fff, 26);
  bytes.writeUInt16LE(height & 0x3fff, 28);
  return bytes;
}
function glbWithImages(imageBytesList, mimeTypes) {
  const bin = Buffer.concat(imageBytesList);
  let offset = 0;
  const bufferViews = imageBytesList.map((bytes) => {
    const view = { buffer: 0, byteOffset: offset, byteLength: bytes.length };
    offset += bytes.length;
    return view;
  });
  return glbWithBin({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: bin.length }], bufferViews,
    images: imageBytesList.map((_, i) => ({ bufferView: i, mimeType: mimeTypes[i] })),
    textures: imageBytesList.map((_, i) => ({ source: i })),
    accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, bin);
}

test("cure6: decoded image pixels are header-parsed and total-budgeted", () => {
  const small = glbWithImages(
    [pngHeader(2, 3), jpegHeader(4, 5), webpVp8lHeader(6, 7),
      webpVp8xHeader(8, 9), webpVp8Header(10, 11)],
    ["image/png", "image/jpeg", "image/webp", "image/webp", "image/webp"]);
  assert.equal(inspectGlb(small).ok, true);

  const hugeCases = [
    glbWithImages([pngHeader(30_000, 30_000)], ["image/png"]),
    glbWithImages([jpegHeader(5_000, 4_000)], ["image/jpeg"]),
    glbWithImages([webpVp8lHeader(16_384, 16_384)], ["image/webp"]),
    glbWithImages([webpVp8xHeader(30_000, 30_000)], ["image/webp"]),
    glbWithImages([webpVp8Header(16_383, 16_383)], ["image/webp"]),
    glbWithImages([pngHeader(3_000, 3_000), pngHeader(3_000, 3_000)],
      ["image/png", "image/png"]),
  ];
  for (const buf of hugeCases) {
    const out = inspectGlb(buf);
    assert.equal(out.ok, false);
    assert.equal(out.error, "too_many_image_pixels");
    assert.equal(out.status, 413);
  }

  const dataUri = glbWithJson({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    images: [{ uri: `data:image/png;base64,${pngHeader(30_000, 30_000).toString("base64")}` }],
    textures: [{ source: 0 }],
    accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
  assert.equal(inspectGlb(dataUri).error, "too_many_image_pixels");

  const corruptCases = [
    glbWithImages([Buffer.from("GIF89a123456")], ["image/gif"]),
    glbWithImages([pngHeader(2, 2).subarray(0, 20)], ["image/png"]),
    glbWithImages([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], ["image/jpeg"]),
    glbWithImages([Buffer.concat([Buffer.from([0xff, 0xd8]),
      Buffer.alloc(100, 0xff), jpegHeader(2, 2).subarray(2)])], ["image/jpeg"]),
    glbWithImages([Buffer.from("RIFF1234WEBPVP8L1234")], ["image/webp"]),
    glbWithImages([pngHeader(2, 2)], ["image/jpeg"]),
  ];
  for (const buf of corruptCases) {
    const out = inspectGlb(buf);
    assert.equal(out.ok, false);
    assert.equal(out.error, "invalid_glb");
    assert.equal(out.status, 400);
  }
});

test("cure6: cumulative image-header parsing work is budget-bounded", () => {
  const png = pngHeader(1, 1);
  const manyPngs = glbWithBin({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: png.length }],
    bufferViews: [{ buffer: 0, byteLength: png.length }],
    images: Array.from({ length: 10_000 }, () =>
      ({ bufferView: 0, mimeType: "image/png" })),
    accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, png);
  const pngOut = inspectGlb(manyPngs);
  assert.equal(pngOut.ok, false);
  assert.equal(pngOut.error, "image_header_budget_exceeded");
  assert.equal(pngOut.status, 413);

  const segment = Buffer.from([0xff, 0xe0, 0x00, 0x02]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]),
    ...Array.from({ length: 4094 }, () => segment),
    jpegHeader(1, 1).subarray(2)]);
  const manyJpegs = glbWithBin({ asset: { version: "2.0" },
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: jpeg.length }],
    bufferViews: [{ buffer: 0, byteLength: jpeg.length }],
    images: Array.from({ length: 20 }, () =>
      ({ bufferView: 0, mimeType: "image/jpeg" })),
    accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, jpeg);
  const jpegOut = inspectGlb(manyJpegs);
  assert.equal(jpegOut.ok, false);
  assert.equal(jpegOut.error, "image_header_budget_exceeded");
  assert.equal(jpegOut.status, 413);
});
