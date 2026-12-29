// Remote 3D generation (remote-3d.js): provider order, caps, missing-key
// skips, moderation, and the image path. ALL network is mocked; the GLB is
// a real (tiny, TEST-labelled) glTF binary built in-process.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { Document, NodeIO } from "@gltf-transform/core";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";

import {
  generate3dRemote, reserveUsage, usageCount, GEN3D_CATEGORIES,
} from "../lib/asset-gen/organic/remote-3d.js";
import { generate3dFromPrompt } from "../lib/chat/generate-3d.js";
import { classifyProvenance, marketplaceLicenseDenial } from "../lib/asset-license-gate.js";
import { up as up582 } from "../migrations/582_gen3d_usage.js";
import { publishArtifact, purchaseArtifact } from "../economy/creative-marketplace.js";

async function tinyGlb() {
  const doc = new Document();
  const buf = doc.createBuffer();
  const pos = doc.createAccessor().setType("VEC3")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1])).setBuffer(buf);
  const idx = doc.createAccessor().setType("SCALAR")
    .setArray(new Uint32Array([0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3])).setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute("POSITION", pos).setIndices(idx);
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  return Buffer.from(await new NodeIO().writeBinary(doc));
}

const GLB = await tinyGlb();
const PNG_B64 = "iVBORw0KGgo="; // TEST fixture header bytes only
const noSleep = async () => {};

function jsonRes(body, status = 200) {
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: () => null },
    json: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}
function glbRes() {
  return {
    ok: true, status: 200,
    headers: { get: (n) => (n === "content-length" ? String(GLB.length) : null) },
    json: async () => ({}),
    arrayBuffer: async () => GLB.buffer.slice(GLB.byteOffset, GLB.byteOffset + GLB.byteLength),
  };
}

const brainOk = async () => ({
  ok: true,
  text: JSON.stringify({ ok: true, prompt: "a small ceramic owl figurine, glazed brown", category: "critter" }),
});
const visionOk = async () => ({ ok: true, content: JSON.stringify({ ok: true }) });

function meshyOkFetch(calls) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
    const u = String(url);
    if (u.endsWith("/openapi/v2/text-to-3d") || u.endsWith("/openapi/v2/image-to-3d")) {
      return jsonRes({ id: "task-test-1" }, 202);
    }
    if (u.includes("/openapi/v2/tasks/")) {
      return jsonRes({ status: "SUCCEEDED", output: { model_urls: { glb: "https://cdn.example.test/model.glb" } } });
    }
    if (u === "https://cdn.example.test/model.glb") return glbRes();
    throw new Error(`unexpected fetch ${u}`);
  };
}

function freshDb() {
  const db = new Database(":memory:");
  up582(db);
  return db;
}

const baseEnv = { MESHY_API_KEY: "test-key", FAL_KEY: "test-key", GEN3D_POLL_MS: "250" };

describe("remote 3D generation", () => {
  it("text: brain cleans + categorizes, primary provider returns an owned GLB", async () => {
    const calls = [];
    const db = freshDb();
    const r = await generate3dRemote({
      prompt: "hey make me an owl thing pls", userId: "u1", db, env: baseEnv,
      fetchImpl: meshyOkFetch(calls), sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.provider, "meshy");
    assert.equal(r.licenseClass, "owned");
    assert.equal(r.category, "critter");
    assert.equal(r.lod0MaxTris, GEN3D_CATEGORIES.critter);
    assert.equal(calls[0].body.prompt, "a small ceramic owl figurine, glazed brown");
    assert.equal(calls[0].body.target_polycount, GEN3D_CATEGORIES.critter);
    assert.deepEqual(calls[0].body.target_formats, ["glb"]);
    assert.equal(usageCount(db, { scope: "user_day", period: new Date().toISOString().slice(0, 10), userId: "u1" }), 1);
    assert.equal(usageCount(db, { scope: "primary_month", period: new Date().toISOString().slice(0, 7), userId: "" }), 1);
  });

  it("fallback order: primary credits exhausted -> fal -> model", async () => {
    const order = [];
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      order.push(u);
      if (u.includes("api.meshy.ai")) return jsonRes({ error: { message: "insufficient credits" } }, 402);
      if (u === "https://queue.fal.run/fal-ai/trellis") {
        return jsonRes({ request_id: "r1", status_url: "https://queue.fal.run/fal-ai/trellis/requests/r1/status", response_url: "https://queue.fal.run/fal-ai/trellis/requests/r1" });
      }
      if (u.endsWith("/status")) return jsonRes({ status: "COMPLETED" });
      if (u.endsWith("/requests/r1")) return jsonRes({ model_mesh: { url: "https://cdn.example.test/fal.glb" } });
      if (u === "https://cdn.example.test/fal.glb") return glbRes();
      throw new Error(`unexpected fetch ${u}`);
    };
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u2", db: freshDb(), env: baseEnv,
      fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
      hfGenerate: async () => { throw new Error("hf must not run"); },
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.provider, "fal");
    assert.equal(r.licenseClass, "blocked_pending", "no evidenced fal licence class in-repo: conservative");
    assert.deepEqual(r.attempts, [
      { provider: "meshy", reason: "credits_exhausted" },
      { provider: "fal", reason: "ok" },
    ]);
    assert.ok(order[0].includes("api.meshy.ai") && order[1].includes("queue.fal.run"));
  });

  it("fallback order: primary and fal fail -> Hugging Face fallback", async () => {
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes("api.meshy.ai")) return jsonRes({ error: "boom" }, 500);
      if (u.includes("queue.fal.run")) return jsonRes({ error: "boom" }, 500);
      throw new Error(`unexpected fetch ${u}`);
    };
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u3", db: freshDb(), env: baseEnv,
      fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
      hfGenerate: async () => ({ ok: true, glbBuffer: GLB, conceptB64: PNG_B64 }),
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.provider, "huggingface");
    assert.deepEqual(r.attempts.map((a) => a.provider), ["meshy", "fal", "huggingface"]);
  });

  it("missing keys skip providers cleanly; nothing configured is honest", async () => {
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u4", db: freshDb(), env: {},
      fetchImpl: async () => { throw new Error("network must not run"); },
      sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
      hfGenerate: async () => ({ ok: true, glbBuffer: GLB }),
    });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.attempts.slice(0, 2), [
      { provider: "meshy", reason: "not_configured" },
      { provider: "fal", reason: "not_configured" },
    ]);
    const none = await generate3dRemote({
      prompt: "a wooden chair", userId: "u5", db: freshDb(), env: {},
      fetchImpl: async () => { throw new Error("network must not run"); },
      sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(none.ok, false);
    assert.equal(none.reason, "not_configured");
    assert.match(none.error, /not configured/);
  });

  it("daily cap: second generation is capped, failures release the slot", async () => {
    const db = freshDb();
    const env = { ...baseEnv, GEN3D_DAILY_CAP: "1" };
    const calls = [];
    const okFetch = meshyOkFetch(calls);
    const first = await generate3dRemote({
      prompt: "an owl", userId: "u6", db, env, fetchImpl: okFetch, sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(first.ok, true);
    const callsAfterFirst = calls.length;
    const second = await generate3dRemote({
      prompt: "another owl", userId: "u6", db, env, fetchImpl: okFetch, sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(second.ok, false);
    assert.equal(second.reason, "daily_cap");
    assert.match(second.error, /today's limit of 1/);
    assert.equal(calls.length, callsAfterFirst, "capped request never reaches a provider");

    const failDb = freshDb();
    const failing = async () => jsonRes({ error: "boom" }, 500);
    const failed = await generate3dRemote({
      prompt: "an owl", userId: "u7", db: failDb, env: { ...env, FAL_KEY: "" },
      fetchImpl: failing, sleep: noSleep, brainChat: brainOk,
      hfGenerate: async () => ({ ok: false, reason: "no_python_env" }),
    });
    assert.equal(failed.ok, false);
    const retry = await generate3dRemote({
      prompt: "an owl", userId: "u7", db: failDb, env, fetchImpl: meshyOkFetch([]),
      sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(retry.ok, true, "a failed generation does not burn the daily slot");
  });

  it("monthly primary budget: exhausted budget skips primary to fallback", async () => {
    const db = freshDb();
    const env = { ...baseEnv, GEN3D_MONTHLY_PRIMARY_BUDGET: "1", GEN3D_DAILY_CAP: "10" };
    const first = await generate3dRemote({
      prompt: "an owl", userId: "u8", db, env, fetchImpl: meshyOkFetch([]),
      sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(first.provider, "meshy");
    let meshyHits = 0;
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes("api.meshy.ai")) { meshyHits += 1; return jsonRes({ error: "x" }, 500); }
      if (u === "https://queue.fal.run/fal-ai/trellis") {
        return jsonRes({ status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
      }
      if (u === "https://queue.fal.run/s") return jsonRes({ status: "COMPLETED" });
      if (u === "https://queue.fal.run/r") return jsonRes({ model_mesh: { url: "https://cdn.example.test/fal.glb" } });
      if (u.endsWith("fal.glb")) return glbRes();
      throw new Error(`unexpected fetch ${u}`);
    };
    const second = await generate3dRemote({
      prompt: "a chair", userId: "u9", db, env, fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
    });
    assert.equal(second.ok, true, second.error);
    assert.equal(second.provider, "fal");
    assert.equal(meshyHits, 0, "primary is not called once the monthly budget is spent");
    assert.deepEqual(second.attempts[0], { provider: "meshy", reason: "monthly_budget_exhausted" });
  });

  it("moderation reject: brain refusal never reaches a provider, prep is counted", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      prompt: "something disallowed", userId: "u10", db, env: baseEnv,
      fetchImpl: async () => { throw new Error("network must not run"); },
      sleep: noSleep,
      brainChat: async () => ({ ok: true, text: JSON.stringify({ ok: false, reason: "unsafe" }) }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "rejected");
    assert.equal(usageCount(db, { scope: "user_day", period: new Date().toISOString().slice(0, 10), userId: "u10" }), 1, "moderation/prep spend is counted");
  });

  it("image input skips prompt rewriting and goes straight to image-to-3D", async () => {
    const calls = [];
    const r = await generate3dRemote({
      imageB64: PNG_B64, userId: "u11", db: freshDb(), env: baseEnv,
      fetchImpl: meshyOkFetch(calls), sleep: noSleep,
      brainChat: async () => { throw new Error("rewrite must not run for image input"); },
      callVision: visionOk,
    });
    assert.equal(r.ok, true, r.error);
    assert.ok(calls[0].url.endsWith("/openapi/v2/image-to-3d"));
    assert.match(calls[0].body.image_url, /^data:image\/png;base64,/);
    assert.equal(calls[0].body.prompt, undefined);
  });

  it("image moderation reject stops generation", async () => {
    const r = await generate3dRemote({
      imageB64: PNG_B64, userId: "u12", db: freshDb(), env: baseEnv,
      fetchImpl: async () => { throw new Error("network must not run"); },
      sleep: noSleep,
      callVision: async () => ({ ok: true, content: JSON.stringify({ ok: false, reason: "unsafe" }) }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "rejected");
  });

  it("usage reservations are atomic under the cap", () => {
    const db = freshDb();
    const args = { scope: "user_day", period: "2026-12-29", userId: "u13", cap: 2 };
    assert.equal(reserveUsage(db, args).ok, true);
    assert.equal(reserveUsage(db, args).ok, true);
    assert.equal(reserveUsage(db, args).ok, false);
    assert.equal(usageCount(db, args), 2);
  });
});

describe("licence class for generated assets", () => {
  it("declaration/tag alone never overrides blocked or in-game-only", () => {
    const on = { env: { FF_ASSET_LICENSE_GATE: "1" } };
    const declared = { meta: { generator: "meshy", licenseClass: "owned", file: "owl.glb" } };
    assert.equal(classifyProvenance(declared).licenseClass, "blocked_pending");
    assert.equal(marketplaceLicenseDenial(declared, on)?.code, "LICENSE_BLOCKED_PENDING");
    const tagged = { meta: { source: "meshy", tags: ["license:owned"], file: "owl.glb" } };
    assert.equal(marketplaceLicenseDenial(tagged, on)?.code, "LICENSE_BLOCKED_PENDING");
    const mixamo = { meta: { source: "mixamo", licenseClass: "owned", tags: ["license:tradeable"], file: "ch.fbx" } };
    assert.equal(classifyProvenance(mixamo).licenseClass, "in_game_only");
    assert.equal(marketplaceLicenseDenial(mixamo, on)?.code, "LICENSE_IN_GAME_ONLY");
    const older = { meta: { source: "meshy", file: "boss.glb" } };
    assert.equal(classifyProvenance(older).licenseClass, "blocked_pending");
    assert.equal(marketplaceLicenseDenial(older, on)?.code, "LICENSE_BLOCKED_PENDING");
  });

  it("new primary asset is owned only via its hash-bound server record", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      prompt: "an owl", userId: "u-lic", db, env: baseEnv,
      fetchImpl: meshyOkFetch([]), sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.licenseClass, "owned");
    assert.ok(r.provenanceId);
    const on = { env: { FF_ASSET_LICENSE_GATE: "1" }, db };
    // Genuine asset: the actual GLB bytes ride on the artifact; the
    // declared hash is present but is never the evidence.
    const asset = {
      meta: { generator: "meshy", file: "owl.glb", gen3dProvenanceId: r.provenanceId, glbSha256: r.glbSha256 },
      data: { kind: "mesh", glb_b64: GLB.toString("base64") },
    };
    // Sold content is server-resolved: the DTU/registry artifact the
    // server loaded (serverArtifact), bound to the generating seller.
    assert.equal(classifyProvenance(asset, { db, serverArtifact: asset, sellerId: "u-lic" }).licenseClass, "owned");
    assert.equal(marketplaceLicenseDenial(asset, { ...on, serverArtifact: asset, sellerId: "u-lic" }), null);
    // The listing object's own glb_b64 is seller-controlled and is
    // never hashed: without server-resolved content it stays blocked.
    assert.equal(classifyProvenance(asset, { db, sellerId: "u-lic" }).licenseClass, "blocked_pending");
    // Provenance does not transfer to a different seller.
    assert.equal(classifyProvenance(asset, { db, serverArtifact: asset, sellerId: "someone-else" }).licenseClass, "blocked_pending");
    // Copied provenance id + copied declared hash on DIFFERENT bytes:
    // blocked, however faithfully the hash was copied with it.
    const otherBytes = Buffer.concat([GLB, Buffer.from("TEST-different")]);
    const forged = {
      meta: { generator: "meshy", file: "other.glb", gen3dProvenanceId: r.provenanceId, glbSha256: r.glbSha256, fileHash: r.glbSha256 },
      data: { kind: "mesh", glb_b64: otherBytes.toString("base64") },
    };
    assert.equal(classifyProvenance(forged, { db, serverArtifact: forged, sellerId: "u-lic" }).licenseClass, "blocked_pending");
    assert.equal(marketplaceLicenseDenial(forged, { ...on, serverArtifact: forged, sellerId: "u-lic" })?.code, "LICENSE_BLOCKED_PENDING");
    // Copied provenance + hash with no actual bytes held: blocked.
    const noBytes = { meta: { generator: "meshy", file: "owl.glb", gen3dProvenanceId: r.provenanceId, glbSha256: r.glbSha256 } };
    assert.equal(marketplaceLicenseDenial(noBytes, on)?.code, "LICENSE_BLOCKED_PENDING");
    // No db to verify against: stays blocked.
    assert.equal(classifyProvenance(asset).licenseClass, "blocked_pending");
    // Restrictive markers still win over a verified record: Mixamo
    // evidence is in_game_only, never upgraded to owned.
    const mixamoClaim = {
      meta: { source: "mixamo", file: "ch.fbx", gen3dProvenanceId: r.provenanceId },
      data: { glb_b64: GLB.toString("base64") },
    };
    assert.equal(classifyProvenance(mixamoClaim, { db, serverArtifact: mixamoClaim, sellerId: "u-lic" }).licenseClass, "in_game_only");
  });

  it("declaration-only owned (no provenance) never classifies owned", () => {
    const on = { env: { FF_ASSET_LICENSE_GATE: "1" }, db: freshDb() };
    for (const artifact of [
      { meta: { licenseClass: "owned", file: "x.glb" } },
      { meta: { license_class: "owned", file: "x.glb" } },
      { meta: { tags: ["license:owned"], file: "x.glb" } },
      { meta: { source: "concord", licenseClass: "owned", file: "x.glb" } },
    ]) {
      assert.equal(classifyProvenance(artifact, { db: on.db }).licenseClass, "blocked_pending");
      assert.equal(marketplaceLicenseDenial(artifact, on)?.code, "LICENSE_BLOCKED_PENDING");
    }
  });

  it("fal/HF/trellis registry source is blocked_pending, tag or no tag", () => {
    const on = { env: { FF_ASSET_LICENSE_GATE: "1" } };
    for (const artifact of [
      { meta: { source: "trellis", tags: ["fal", "ai-generated", "concord-organic-pipeline"], file: "x.glb" } },
      { meta: { source: "trellis", file: "x.glb" } },
      { meta: { source: "fal", file: "x.glb" } },
      { meta: { generator: "huggingface", file: "x.glb" } },
      { meta: { source: "FLUX + TRELLIS organic", file: "x.glb" } },
      // Registry row shape, licence tag absent.
      { source: "trellis", tags_json: JSON.stringify(["fal", "ai-generated"]), local_path: "/tmp/x_lods.glb" },
      { source: "fal", tags_json: "[]", local_path: "/tmp/x_lods.glb" },
      { source: "huggingface", tags_json: "[]", local_path: "/tmp/x_lods.glb" },
    ]) {
      assert.equal(classifyProvenance(artifact).licenseClass, "blocked_pending", JSON.stringify(artifact));
      assert.equal(marketplaceLicenseDenial(artifact, on)?.code, "LICENSE_BLOCKED_PENDING");
    }
  });

  it("publish hashes actual file bytes; copied provenance blocked, genuine lists and purchases", async () => {
    const db = freshDb();
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, declared_regional TEXT, declared_national TEXT);
      CREATE TABLE creative_artifacts (
        id TEXT PRIMARY KEY, creator_id TEXT, type TEXT, title TEXT, description TEXT,
        tags_json TEXT, genre TEXT, medium TEXT, language TEXT, duration_seconds INTEGER,
        width INTEGER, height INTEGER, file_path TEXT, file_size INTEGER, file_hash TEXT,
        preview_path TEXT, location_regional TEXT, location_national TEXT,
        federation_tier TEXT, license_type TEXT, license_json TEXT,
        is_derivative INTEGER, lineage_depth INTEGER, marketplace_status TEXT,
        price REAL, tier_prices_json TEXT, dedup_verified INTEGER,
        created_at TEXT, updated_at TEXT);
      CREATE TABLE creative_usage_licenses (
        id TEXT PRIMARY KEY, artifact_id TEXT, licensee_id TEXT,
        license_type TEXT, status TEXT);
      CREATE TABLE economy_ledger (
        id TEXT PRIMARY KEY, type TEXT, from_user_id TEXT, to_user_id TEXT,
        metadata_json TEXT, created_at TEXT);
    `);
    db.prepare("INSERT INTO users (id) VALUES ('creator1'), ('buyer1'), ('u-pub')").run();
    const r = await generate3dRemote({
      prompt: "an owl", userId: "u-pub", db, env: baseEnv,
      fetchImpl: meshyOkFetch([]), sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(r.ok, true, r.error);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gen3d-lic-"));
    const genuineFile = path.join(dir, "genuine.glb");
    const otherFile = path.join(dir, "other.glb");
    fs.writeFileSync(genuineFile, GLB);
    fs.writeFileSync(otherFile, Buffer.concat([GLB, Buffer.from("TEST-different")]));
    const genuineHash = crypto.createHash("sha256").update(GLB).digest("hex");
    const prevRoots = process.env.CONCORD_ASSET_ROOTS;
    process.env.CONCORD_ASSET_ROOTS = dir;
    const prevGate = process.env.FF_ASSET_LICENSE_GATE;
    const prevStores = process.env.CONCORDIA_FF_ECON_STORES;
    process.env.FF_ASSET_LICENSE_GATE = "1";
    process.env.CONCORDIA_FF_ECON_STORES = "1";
    delete process.env.CONCORD_MONEY_LIVE;
    try {
      const base = {
        creatorId: "u-pub", type: "threed_model", title: "TEST owl",
        description: "TEST ".repeat(30), price: 10,
        // Declared hash/size are the genuine ones in both cases; only
        // the actual file bytes differ.
        fileHash: genuineHash, fileSize: GLB.length,
        creative: { generator: "meshy", gen3dProvenanceId: r.provenanceId, licenseClass: "owned" },
      };
      const forged = publishArtifact(db, { ...base, filePath: otherFile });
      assert.equal(forged.ok, false, JSON.stringify(forged));
      assert.equal(forged.code, "LICENSE_BLOCKED_PENDING");
      const genuine = publishArtifact(db, { ...base, filePath: genuineFile });
      assert.equal(genuine.ok, true, JSON.stringify(genuine));
      assert.equal(genuine.artifact.fileHash, genuineHash, "stored hash is server-computed from actual bytes");
      const row = db.prepare("SELECT file_hash, license_json FROM creative_artifacts WHERE id = ?")
        .get(genuine.artifact.id);
      assert.equal(row.file_hash, genuineHash);
      assert.equal(JSON.parse(row.license_json).gen3dProvenanceId, r.provenanceId,
        "provenance persisted server-side for purchase re-verification");
      // Genuine purchase (record-only rail, money off) verifies.
      const bought = purchaseArtifact(db, { buyerId: "buyer1", artifactId: genuine.artifact.id });
      assert.equal(bought.ok, true, JSON.stringify(bought));
      assert.equal(bought.recordOnly, true);
      // Bytes swapped after publish: purchase re-hashes server-held
      // content and refuses, declared/recorded hash notwithstanding.
      fs.writeFileSync(genuineFile, Buffer.concat([GLB, Buffer.from("TEST-swapped")]));
      const swapped = purchaseArtifact(db, { buyerId: "buyer1", artifactId: genuine.artifact.id });
      assert.equal(swapped.ok, false);
      assert.equal(swapped.code, "LICENSE_BLOCKED_PENDING");
      // A directly-inserted forged listing (copied provenance + hash in
      // license_json/file_hash, different file) is refused at purchase.
      db.prepare(`INSERT INTO creative_artifacts
        (id, creator_id, type, title, file_path, file_size, file_hash,
         license_type, license_json, marketplace_status, price, tags_json)
        VALUES ('ca_forged', 'u-pub', 'threed_model', 'TEST forged', ?, ?, ?,
         'standard', ?, 'active', 10, '[]')`)
        .run(otherFile, GLB.length, genuineHash, JSON.stringify({
          generator: "meshy", gen3dProvenanceId: r.provenanceId,
          licenseClass: "owned", fileHash: genuineHash,
        }));
      const forgedBuy = purchaseArtifact(db, { buyerId: "buyer1", artifactId: "ca_forged" });
      assert.equal(forgedBuy.ok, false);
      assert.equal(forgedBuy.code, "LICENSE_BLOCKED_PENDING");
      // Declaration-only owned publish is refused too.
      const declaredOnly = publishArtifact(db, {
        ...base, filePath: genuineFile,
        creative: { licenseClass: "owned" },
      });
      assert.equal(declaredOnly.ok, false);
      assert.equal(declaredOnly.code, "LICENSE_BLOCKED_PENDING");
      // fal/trellis publish without a blocked tag is refused.
      const trellis = publishArtifact(db, {
        ...base, filePath: otherFile, fileHash: "a".repeat(64),
        creative: { source: "trellis", tags: ["fal", "ai-generated"] },
      });
      assert.equal(trellis.ok, false);
      assert.equal(trellis.code, "LICENSE_BLOCKED_PENDING");
    } finally {
      if (prevRoots === undefined) delete process.env.CONCORD_ASSET_ROOTS;
      else process.env.CONCORD_ASSET_ROOTS = prevRoots;
      if (prevGate === undefined) delete process.env.FF_ASSET_LICENSE_GATE;
      else process.env.FF_ASSET_LICENSE_GATE = prevGate;
      if (prevStores === undefined) delete process.env.CONCORDIA_FF_ECON_STORES;
      else process.env.CONCORDIA_FF_ECON_STORES = prevStores;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("chat generate_3d path", () => {
  it("returns a decimated mesh plus the real GLB and licence class", async () => {
    const calls = [];
    const r = await generate3dFromPrompt("a small owl", {
      env: baseEnv, fetchImpl: meshyOkFetch(calls), sleep: noSleep,
      brainChat: brainOk, userId: "u14", db: freshDb(),
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.mesh.triangleCount, 4);
    assert.equal(r.licenseClass, "owned");
    assert.equal(Buffer.from(r.glbB64, "base64").subarray(0, 4).toString("ascii"), "glTF");
  });

  it("a short JSON turn is a budget reply, never a started generation", async () => {
    let hits = 0;
    const r = await generate3dFromPrompt("a small owl", {
      env: baseEnv, transport: "json", deadlineMs: Date.now() + 30_000,
      fetchImpl: async () => { hits += 1; throw new Error("must not run"); },
      brainChat: brainOk,
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "mesh_budget");
    assert.match(r.error, /streaming chat/i);
    assert.equal(hits, 0);
  });
});

describe("auditor cure pins", () => {
  it("fal queue URLs: auth never leaves the allowlisted https host", async () => {
    const seen = [];
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      seen.push({ u, auth: init.headers?.Authorization || null });
      if (u.includes("api.meshy.ai")) return jsonRes({ error: "boom" }, 500);
      if (u === "https://queue.fal.run/fal-ai/trellis") {
        return jsonRes({
          status_url: "https://evil.example.test/status",
          response_url: "http://queue.fal.run/fal-ai/trellis/requests/r1",
        });
      }
      throw new Error(`credential steered to ${u}`);
    };
    const r = await generate3dRemote({
      prompt: "a chair", userId: "u-fal1", db: freshDb(), env: baseEnv,
      fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
      hfGenerate: async () => ({ ok: true, glbBuffer: GLB }),
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.provider, "huggingface");
    assert.equal(r.licenseClass, "blocked_pending", "no evidenced HF licence class: conservative");
    assert.ok(seen.every((c) => !c.u.includes("evil.example.test")));
    assert.deepEqual(r.attempts[1], { provider: "fal", reason: "provider_error" });
  });

  it("fal request_id: queue URLs are constructed, returned evil URLs ignored", async () => {
    const seen = [];
    const fetchImpl = async (url) => {
      const u = String(url);
      seen.push(u);
      if (u.includes("api.meshy.ai")) return jsonRes({ error: "boom" }, 500);
      if (u === "https://queue.fal.run/fal-ai/trellis") {
        return jsonRes({ request_id: "r9", status_url: "https://evil.example.test/s", response_url: "https://evil.example.test/r" });
      }
      if (u === "https://queue.fal.run/fal-ai/trellis/requests/r9/status") return jsonRes({ status: "COMPLETED" });
      if (u === "https://queue.fal.run/fal-ai/trellis/requests/r9") return jsonRes({ model_mesh: { url: "https://cdn.example.test/fal.glb" } });
      if (u.endsWith("fal.glb")) return glbRes();
      throw new Error(`unexpected fetch ${u}`);
    };
    const r = await generate3dRemote({
      prompt: "a chair", userId: "u-fal2", db: freshDb(), env: baseEnv,
      fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.provider, "fal");
    assert.ok(seen.every((u) => !u.includes("evil.example.test")));
  });

  it("moderation: malformed verdicts fail closed, text and image", async () => {
    for (const verdict of [{ ok: "true", prompt: "a chair", category: "prop" }, {}, { ok: 1, prompt: "a chair" }, { ok: true, prompt: "!!!" }]) {
      let hits = 0;
      const r = await generate3dRemote({
        prompt: "a chair", userId: "u-mod", db: freshDb(), env: baseEnv,
        fetchImpl: async () => { hits += 1; throw new Error("must not run"); },
        sleep: noSleep,
        brainChat: async () => ({ ok: true, text: JSON.stringify(verdict) }),
      });
      assert.equal(r.ok, false, JSON.stringify(verdict));
      assert.equal(r.reason, "moderation_malformed");
      assert.equal(hits, 0);
    }
    for (const verdict of [{}, { ok: 1 }, { ok: "yes" }]) {
      const r = await generate3dRemote({
        imageB64: PNG_B64, userId: "u-mod2", db: freshDb(), env: baseEnv,
        fetchImpl: async () => { throw new Error("must not run"); },
        sleep: noSleep,
        callVision: async () => ({ ok: true, content: JSON.stringify(verdict) }),
      });
      assert.equal(r.ok, false);
      assert.equal(r.reason, "moderation_malformed");
    }
  });

  it("download throw and concept throw fall through; daily slot released", async () => {
    const db = freshDb();
    const env = { ...baseEnv, GEN3D_DAILY_CAP: "1" };
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.endsWith("/openapi/v2/text-to-3d")) return jsonRes({ id: "t1" }, 202);
      if (u.includes("/openapi/v2/tasks/")) {
        return jsonRes({ status: "SUCCEEDED", output: { model_urls: { glb: "https://cdn.example.test/m.glb" } } });
      }
      throw new Error("socket reset");
    };
    const r = await generate3dRemote({
      prompt: "a chair", userId: "u-dl", db, env, fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => { throw new Error("concept boom"); },
      hfGenerate: async () => ({ ok: false, reason: "no_python_env" }),
    });
    assert.equal(r.ok, false);
    assert.deepEqual(r.attempts, [
      { provider: "meshy", reason: "provider_unreachable" },
      { provider: "fal", reason: "concept_failed" },
      { provider: "huggingface", reason: "concept_failed" },
    ]);
    const retry = await generate3dRemote({
      prompt: "a chair", userId: "u-dl", db, env,
      fetchImpl: meshyOkFetch([]), sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(retry.ok, true, "failed download/concept did not burn the daily slot");
  });

  it("poll HTTP: 401/404 terminal, repeated 5xx terminal after 3", async () => {
    let meshyPolls = 0;
    const fetch401 = async (url) => {
      const u = String(url);
      if (u.endsWith("/openapi/v2/text-to-3d")) return jsonRes({ id: "t1" }, 202);
      if (u.includes("/openapi/v2/tasks/")) { meshyPolls += 1; return jsonRes({ error: "unauthorized" }, 401); }
      if (u === "https://queue.fal.run/fal-ai/trellis") {
        return jsonRes({ status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
      }
      if (u === "https://queue.fal.run/s") return jsonRes({ error: "gone" }, 404);
      throw new Error(`unexpected ${u}`);
    };
    const r = await generate3dRemote({
      prompt: "a chair", userId: "u-poll", db: freshDb(), env: baseEnv,
      fetchImpl: fetch401, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
      hfGenerate: async () => ({ ok: true, glbBuffer: GLB }),
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(meshyPolls, 1, "401 does not burn the deadline polling");
    assert.deepEqual(r.attempts.slice(0, 2), [
      { provider: "meshy", reason: "provider_auth" },
      { provider: "fal", reason: "provider_error" },
    ]);

    let polls500 = 0;
    const fetch500 = async (url) => {
      const u = String(url);
      if (u.endsWith("/openapi/v2/text-to-3d")) return jsonRes({ id: "t1" }, 202);
      if (u.includes("/openapi/v2/tasks/")) { polls500 += 1; return jsonRes({ error: "boom" }, 500); }
      throw new Error(`unexpected ${u}`);
    };
    const r2 = await generate3dRemote({
      prompt: "a chair", userId: "u-poll2", db: freshDb(),
      env: { ...baseEnv, FAL_KEY: "" },
      fetchImpl: fetch500, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
      hfGenerate: async () => ({ ok: true, glbBuffer: GLB }),
    });
    assert.equal(r2.ok, true, r2.error);
    assert.equal(polls500, 3, "repeated 5xx is terminal, not deadline-burning");
    assert.equal(r2.attempts[0].reason, "provider_error");
  });

  it("SSRF: private IPv6/mapped literals and redirect hops are refused", async () => {
    const { assertDownloadableUrl } = await import("../lib/asset-gen/organic/remote-3d.js");
    for (const u of [
      "https://[::1]/m.glb", "https://[fe80::1]/m.glb", "https://[fd00::1]/m.glb",
      "https://[fc00::1]/m.glb", "https://[::ffff:7f00:1]/m.glb",
      "https://127.0.0.1/m.glb", "https://169.254.169.254/m.glb",
      "http://cdn.example.test/m.glb", "https://user:pass@cdn.example.test/m.glb",
    ]) assert.equal(assertDownloadableUrl(u), false, u);
    assert.equal(assertDownloadableUrl("https://cdn.example.test/m.glb"), true);

    for (const location of ["https://[::1]/m.glb", "http://cdn.example.test/m.glb", "https://[fd00::9]/m.glb"]) {
      const fetchImpl = async (url) => {
        const u = String(url);
        if (u.endsWith("/openapi/v2/text-to-3d")) return jsonRes({ id: "t1" }, 202);
        if (u.includes("/openapi/v2/tasks/")) {
          return jsonRes({ status: "SUCCEEDED", output: { model_urls: { glb: "https://cdn.example.test/redir" } } });
        }
        if (u === "https://cdn.example.test/redir") {
          return { ok: false, status: 302, headers: { get: (n) => (n === "location" ? location : null) }, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
        }
        throw new Error(`redirect followed to ${u}`);
      };
      const r = await generate3dRemote({
        prompt: "a chair", userId: "u-ssrf", db: freshDb(),
        env: { ...baseEnv, FAL_KEY: "" }, fetchImpl, sleep: noSleep, brainChat: brainOk,
        conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
        hfGenerate: async () => ({ ok: true, glbBuffer: GLB }),
      });
      assert.equal(r.ok, true, location);
      assert.equal(r.provider, "huggingface", location);
    }
  });

  it("SSRF pinned path: https downgrade redirect is refused per hop", async () => {
    const { validateSafeFetchUrl, fetchWithPinnedIp, __setPinnedDispatcherFactory } =
      await import("../lib/ssrf-guard.js");
    const prevFetch = globalThis.fetch;
    __setPinnedDispatcherFactory(() => undefined);
    globalThis.fetch = async () => new Response(null, {
      status: 302, headers: { location: "http://93.184.216.34/model.glb" },
    });
    try {
      const check = await validateSafeFetchUrl("https://93.184.216.34/model.glb", { allowHttp: false });
      assert.equal(check.ok, true);
      await assert.rejects(
        fetchWithPinnedIp(check, { allowHttp: false, timeoutMs: 5000 }),
        (err) => err.code === "SSRF_BLOCKED",
      );
    } finally {
      globalThis.fetch = prevFetch;
      __setPinnedDispatcherFactory(null);
    }
  });

  it("image input: cap and sniff in the core, both paths", async () => {
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(32)]).toString("base64");
    const bad = await generate3dRemote({
      imageB64: gif, userId: "u-img", db: freshDb(), env: baseEnv,
      fetchImpl: async () => { throw new Error("must not run"); },
      sleep: noSleep, callVision: visionOk,
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, "bad_image");

    const bigPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4096),
    ]).toString("base64");
    const big = await generate3dRemote({
      imageB64: bigPng, userId: "u-img2", db: freshDb(),
      env: { ...baseEnv, GEN3D_MAX_IMAGE_BYTES: "1024" },
      fetchImpl: async () => { throw new Error("must not run"); },
      sleep: noSleep, callVision: visionOk,
    });
    assert.equal(big.ok, false);
    assert.equal(big.reason, "image_too_large");

    const mismatch = await generate3dRemote({
      imageB64: `data:image/jpeg;base64,${PNG_B64}`, userId: "u-img3", db: freshDb(), env: baseEnv,
      fetchImpl: async () => { throw new Error("must not run"); },
      sleep: noSleep, callVision: visionOk,
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.reason, "bad_image");
  });

  it("env: empty/invalid cap and budget fall back; explicit 0 blocks", async () => {
    const { gen3dConfig } = await import("../lib/asset-gen/organic/remote-3d.js");
    assert.equal(gen3dConfig({ GEN3D_DAILY_CAP: "" }).dailyCap, 3);
    assert.equal(gen3dConfig({ GEN3D_DAILY_CAP: "abc" }).dailyCap, 3);
    assert.equal(gen3dConfig({ GEN3D_MONTHLY_PRIMARY_BUDGET: " " }).monthlyPrimaryBudget, 100);
    assert.equal(gen3dConfig({ GEN3D_DAILY_CAP: "0" }).dailyCap, 0);
    const blocked = await generate3dRemote({
      prompt: "a chair", userId: "u-env", db: freshDb(),
      env: { ...baseEnv, GEN3D_DAILY_CAP: "0" },
      fetchImpl: async () => { throw new Error("must not run"); },
      sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "daily_cap");
  });

  it("partial gen3d_usage shape is repaired, not silently miscounted", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE gen3d_usage (scope TEXT)");
    const args = { scope: "user_day", period: "2026-12-29", userId: "u-partial", cap: 2 };
    assert.equal(reserveUsage(db, args).ok, true);
    assert.equal(reserveUsage(db, args).ok, true);
    assert.equal(reserveUsage(db, args).ok, false);
    assert.equal(usageCount(db, args), 2);
  });

  it("anonymous bucket cannot spend primary; explicit system can", async () => {
    let meshyHits = 0;
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes("api.meshy.ai")) { meshyHits += 1; return jsonRes({ error: "x" }, 500); }
      if (u === "https://queue.fal.run/fal-ai/trellis") {
        return jsonRes({ status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r" });
      }
      if (u === "https://queue.fal.run/s") return jsonRes({ status: "COMPLETED" });
      if (u === "https://queue.fal.run/r") return jsonRes({ model_mesh: { url: "https://cdn.example.test/fal.glb" } });
      if (u.endsWith("fal.glb")) return glbRes();
      throw new Error(`unexpected ${u}`);
    };
    const anon = await generate3dRemote({
      prompt: "a chair", db: freshDb(), env: baseEnv, fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
    });
    assert.equal(anon.ok, true, anon.error);
    assert.equal(anon.provider, "fal");
    assert.equal(meshyHits, 0);
    assert.deepEqual(anon.attempts[0], { provider: "meshy", reason: "anonymous_primary_blocked" });

    const sys = await generate3dRemote({
      prompt: "a chair", db: freshDb(), env: baseEnv, actorKind: "system",
      fetchImpl: meshyOkFetch([]), sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(sys.ok, true, sys.error);
    assert.equal(sys.provider, "meshy");
  });

  it("normalize failure is surfaced and releases the daily slot", async () => {
    const db = freshDb();
    const garbageGlb = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(64, 7)]);
    const deps = {
      env: { GEN3D_DAILY_CAP: "1" }, sleep: noSleep, brainChat: brainOk,
      userId: "u-norm", db,
      hfGenerate: async () => ({ ok: true, glbBuffer: garbageGlb }),
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
    };
    const first = await generate3dFromPrompt("a chair", deps);
    assert.equal(first.ok, false);
    assert.equal(first.stage, "convert");
    assert.equal(first.reason, "normalize_failed");
    const second = await generate3dFromPrompt("a chair", deps);
    assert.equal(second.ok, false);
    assert.equal(second.reason, "normalize_failed", "daily slot was released, not capped");
  });
});

describe("audit cure pins (PR3572 defects 1-8)", () => {
  const month = () => new Date().toISOString().slice(0, 7);

  it("raw detection: GLB magic in content is raw whatever the kind", () => {
    const disguised = {
      meta: { source: "mixamo", kind: "spell_book" },
      data: { kind: "spell_book", content: GLB.toString("base64") },
    };
    assert.equal(classifyProvenance(disguised).isRawAsset, true);
    assert.equal(marketplaceLicenseDenial(disguised, { env: {} })?.code, "LICENSE_IN_GAME_ONLY");
    const dataUrl = { meta: { source: "fal" }, data: { url: `data:model/gltf-binary;base64,${GLB.toString("base64")}` } };
    assert.equal(marketplaceLicenseDenial(dataUrl, { env: {} })?.code, "LICENSE_BLOCKED_PENDING");
  });

  it("asset roots: realpath confinement refuses outside files and symlink escapes", async () => {
    const { confineAssetPath } = await import("../lib/asset-license-gate.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gen3d-root-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gen3d-out-"));
    try {
      const inside = path.join(dir, "a.glb");
      const outFile = path.join(outside, "b.glb");
      fs.writeFileSync(inside, GLB);
      fs.writeFileSync(outFile, GLB);
      fs.symlinkSync(outFile, path.join(dir, "escape.glb"));
      const env = { CONCORD_ASSET_ROOTS: dir };
      assert.equal(confineAssetPath(inside, env), fs.realpathSync(inside));
      assert.equal(confineAssetPath(outFile, env), null);
      assert.equal(confineAssetPath(path.join(dir, "escape.glb"), env), null, "symlink escape refused");
      assert.equal(confineAssetPath("/etc/passwd", env), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("delivery hash: swapped content refused even for unknown class", () => {
    const hash = crypto.createHash("sha256").update(GLB).digest("hex");
    const other = Buffer.concat([GLB, Buffer.from("TEST-swap")]);
    const listing = { meta: { kind: "mesh" }, data: { kind: "mesh" } };
    assert.equal(marketplaceLicenseDenial(listing, {
      env: {}, expectedHash: hash, contentBytes: other,
    })?.code, "CONTENT_HASH_MISMATCH");
    assert.equal(marketplaceLicenseDenial(listing, {
      env: {}, expectedHash: hash, contentBytes: GLB,
    }), null);
    assert.equal(marketplaceLicenseDenial(listing, {
      env: {}, expectedHash: hash,
    })?.code, "CONTENT_HASH_MISMATCH", "missing delivered content refused");
  });

  it("provenance bind: rebinding to different bytes/asset/user refused", async () => {
    const { recordGenerationProvenance, bindGenerationProvenance } =
      await import("../lib/asset-gen/organic/remote-3d.js");
    const db = freshDb();
    const id = recordGenerationProvenance(db, {
      provider: "meshy", licenseClass: "owned", userId: "owner1", glbBuffer: GLB,
    });
    assert.equal(bindGenerationProvenance(db, id, { assetSha256: "a".repeat(64), userId: "owner1" }), true);
    assert.equal(bindGenerationProvenance(db, id, { assetSha256: "b".repeat(64), userId: "owner1" }), false);
    assert.equal(bindGenerationProvenance(db, id, { assetRef: "asset1", userId: "intruder" }), false);
  });

  it("caps: per-user monthly cap and fallback budgets charge provider spend", async () => {
    const db = freshDb();
    const env = { ...baseEnv, GEN3D_DAILY_CAP: "10", GEN3D_USER_MONTHLY_CAP: "1" };
    const first = await generate3dRemote({
      prompt: "an owl", userId: "u-month", db, env,
      fetchImpl: meshyOkFetch([]), sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(first.ok, true, first.error);
    const second = await generate3dRemote({
      prompt: "an owl", userId: "u-month", db, env,
      fetchImpl: meshyOkFetch([]), sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(second.reason, "monthly_cap");

    // fal budget 0: fal is never called, attempt names the budget.
    let falHits = 0;
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes("queue.fal.run")) { falHits += 1; return jsonRes({ error: "x" }, 500); }
      throw new Error(`unexpected ${u}`);
    };
    const r = await generate3dRemote({
      prompt: "a chair", userId: "u-falbudget", db: freshDb(),
      env: { FAL_KEY: "test-key", GEN3D_MONTHLY_FAL_BUDGET: "0" },
      fetchImpl, sleep: noSleep, brainChat: brainOk,
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }), callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(falHits, 0);
    assert.deepEqual(r.attempts.find((a) => a.provider === "fal"),
      { provider: "fal", reason: "monthly_budget_exhausted" });
    assert.equal(usageCount(db, { scope: "user_month", period: month(), userId: "u-month" }), 1);
  });

  it("concept moderation: brain/vision down fails closed for fal/HF", async () => {
    let providerHits = 0;
    const r = await generate3dRemote({
      prompt: "a chair", userId: "u-conceptmod", db: freshDb(),
      env: { FAL_KEY: "test-key" },
      fetchImpl: async () => { providerHits += 1; throw new Error("must not run"); },
      sleep: noSleep,
      brainChat: async () => { throw new Error("brain down"); },
      callVision: async () => { throw new Error("vision down"); },
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
      hfGenerate: async () => { providerHits += 1; return { ok: true, glbBuffer: GLB }; },
    });
    assert.equal(r.ok, false);
    assert.equal(providerHits, 0, "unmoderated concept never reaches fal/HF");
    assert.equal(r.attempts.find((a) => a.provider === "fal")?.reason, "vision_unavailable");
    assert.equal(r.attempts.find((a) => a.provider === "huggingface")?.reason, "vision_unavailable");
  });

  it("fetchJson bound: oversized provider JSON is not materialised", async () => {
    const huge = JSON.stringify({ id: "t1", pad: "x".repeat(2 * 1024 * 1024) });
    const fetchImpl = async () => ({
      ok: true, status: 202, headers: { get: () => null },
      text: async () => huge, json: async () => JSON.parse(huge),
    });
    const r = await generate3dRemote({
      prompt: "an owl", userId: "u-bigjson", db: freshDb(), env: { MESHY_API_KEY: "test-key" },
      fetchImpl, sleep: noSleep, brainChat: brainOk,
    });
    assert.equal(r.ok, false);
    assert.equal(r.attempts[0].provider, "meshy");
    assert.notEqual(r.attempts[0].reason, "ok");
  });

  it("publish: substitute bytes stripped, DTU ownership, whitelist stored license", async () => {
    const db = freshDb();
    db.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, declared_regional TEXT, declared_national TEXT);
      CREATE TABLE creative_artifacts (
        id TEXT PRIMARY KEY, creator_id TEXT, type TEXT, title TEXT, description TEXT,
        tags_json TEXT, genre TEXT, medium TEXT, language TEXT, duration_seconds INTEGER,
        width INTEGER, height INTEGER, file_path TEXT, file_size INTEGER, file_hash TEXT,
        preview_path TEXT, location_regional TEXT, location_national TEXT,
        federation_tier TEXT, license_type TEXT, license_json TEXT,
        is_derivative INTEGER, lineage_depth INTEGER, marketplace_status TEXT,
        price REAL, tier_prices_json TEXT, dedup_verified INTEGER,
        created_at TEXT, updated_at TEXT);
      CREATE TABLE dtus (id TEXT PRIMARY KEY, body_json TEXT, owner_user_id TEXT);
      INSERT INTO users (id) VALUES ('seller1'), ('other1');
    `);
    const body = JSON.stringify({ meta: { generator: "concord" }, data: { kind: "mesh", glb_b64: GLB.toString("base64") } });
    db.prepare("INSERT INTO dtus (id, body_json, owner_user_id) VALUES ('dtu1', ?, 'other1')").run(body);
    const base = {
      creatorId: "seller1", type: "threed_model", title: "TEST owl",
      description: "TEST ".repeat(30), price: 10, fileSize: GLB.length,
      fileHash: "a".repeat(64),
    };
    // Someone else's DTU cannot be listed.
    const notOwned = publishArtifact(db, { ...base, filePath: "dtu://dtu1" });
    assert.equal(notOwned.ok, false);
    assert.equal(notOwned.error, "dtu_not_owned");
    // Raw model at an unconfined path cannot be sold, even with genuine
    // substitute glb_b64 smuggled in creative/license.
    const substitute = publishArtifact(db, {
      ...base, filePath: "/etc/passwd",
      creative: { generator: "meshy", glb_b64: GLB.toString("base64"), filePath: "/etc/passwd" },
      license: { type: "standard", content: GLB.toString("base64"), evil: "x" },
    });
    assert.equal(substitute.ok, false);
    // Owned DTU lists; stored license is whitelist-only.
    db.prepare("UPDATE dtus SET owner_user_id = 'seller1' WHERE id = 'dtu1'").run();
    const listed = publishArtifact(db, {
      ...base, filePath: "dtu://dtu1",
      creative: { generator: "concord", glb_b64: "AAAA", filePath: "/etc/passwd" },
      license: { type: "standard", content: "evil", serverContentHash: "f".repeat(64) },
    });
    assert.equal(listed.ok, true, JSON.stringify(listed));
    const row = db.prepare("SELECT license_json, file_hash FROM creative_artifacts WHERE id = ?")
      .get(listed.artifact.id);
    const lic = JSON.parse(row.license_json);
    assert.equal(lic.content, undefined);
    assert.equal(lic.glb_b64, undefined);
    assert.equal(lic.filePath, undefined);
    assert.notEqual(lic.serverContentHash, "f".repeat(64), "server hash, not seller hash");
    assert.equal(row.file_hash, lic.serverContentHash);
  });
});
