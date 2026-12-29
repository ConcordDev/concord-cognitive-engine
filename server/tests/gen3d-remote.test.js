// Remote 3D generation (remote-3d.js): provider order, caps, missing-key
// skips, moderation, and the image path. ALL network is mocked; the GLB is
// a real (tiny, TEST-labelled) glTF binary built in-process.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { Document, NodeIO } from "@gltf-transform/core";

import {
  generate3dRemote, reserveUsage, usageCount, GEN3D_CATEGORIES,
} from "../lib/asset-gen/organic/remote-3d.js";
import { generate3dFromPrompt } from "../lib/chat/generate-3d.js";
import { classifyProvenance, marketplaceLicenseDenial } from "../lib/asset-license-gate.js";
import { up as up563 } from "../migrations/563_gen3d_usage.js";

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
  up563(db);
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
      hfGenerate: async () => { throw new Error("hf must not run"); },
    });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.provider, "fal");
    assert.equal(r.licenseClass, "tradeable");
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
    });
    assert.equal(second.ok, true, second.error);
    assert.equal(second.provider, "fal");
    assert.equal(meshyHits, 0, "primary is not called once the monthly budget is spent");
    assert.deepEqual(second.attempts[0], { provider: "meshy", reason: "monthly_budget_exhausted" });
  });

  it("moderation reject: brain refusal never reaches a provider or the cap", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      prompt: "something disallowed", userId: "u10", db, env: baseEnv,
      fetchImpl: async () => { throw new Error("network must not run"); },
      sleep: noSleep,
      brainChat: async () => ({ ok: true, text: JSON.stringify({ ok: false, reason: "unsafe" }) }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "rejected");
    assert.equal(usageCount(db, { scope: "user_day", period: new Date().toISOString().slice(0, 10), userId: "u10" }), 0);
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
  it("declared owned lists freely; undeclared older assets stay blocked", () => {
    const on = { env: { FF_ASSET_LICENSE_GATE: "1" } };
    const owned = { meta: { generator: "meshy", licenseClass: "owned", file: "owl.glb" } };
    assert.equal(classifyProvenance(owned).licenseClass, "owned");
    assert.equal(marketplaceLicenseDenial(owned, on), null);
    const tagged = { meta: { source: "meshy", tags: ["license:owned"], file: "owl.glb" } };
    assert.equal(marketplaceLicenseDenial(tagged, on), null);
    const older = { meta: { source: "meshy", file: "boss.glb" } };
    assert.equal(classifyProvenance(older).licenseClass, "blocked_pending");
    assert.equal(marketplaceLicenseDenial(older, on)?.code, "LICENSE_BLOCKED_PENDING");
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
