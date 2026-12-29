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
    const asset = { meta: { generator: "meshy", file: "owl.glb", gen3dProvenanceId: r.provenanceId, glbSha256: r.glbSha256 } };
    assert.equal(classifyProvenance(asset, { db }).licenseClass, "owned");
    assert.equal(marketplaceLicenseDenial(asset, on), null);
    // Same provenance id on different bytes does not verify.
    const forged = { meta: { generator: "meshy", file: "other.glb", gen3dProvenanceId: r.provenanceId, glbSha256: "0".repeat(64) } };
    assert.equal(marketplaceLicenseDenial(forged, on)?.code, "LICENSE_BLOCKED_PENDING");
    // No db to verify against: stays blocked.
    assert.equal(classifyProvenance(asset).licenseClass, "blocked_pending");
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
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
      { provider: "huggingface", reason: "no_python_env" },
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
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
      conceptImage: async () => ({ ok: true, imageB64: PNG_B64 }),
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
