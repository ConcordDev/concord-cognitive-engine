// Cure-3 pins: assetRef/owner spoofing, first-byte-field laundering,
// raw-detection encodings, budget reservation leaks, unbounded reads.
// All fixtures are TEST-labelled synthetic bytes; network is mocked.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";

import {
  generate3dRemote, recordGenerationProvenance, bindGenerationProvenance,
  usageCount,
} from "../lib/asset-gen/organic/remote-3d.js";
import { classifyProvenance, marketplaceLicenseDenial } from "../lib/asset-license-gate.js";
import { up as up582 } from "../migrations/582_gen3d_usage.js";

const genuine = Buffer.from("glTF\x02\x00\x00\x00TEST-genuine-bytes");
const other = Buffer.from("glTF\x02\x00\x00\x00TEST-different-bytes!");
const b64 = (b) => b.toString("base64");
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const on = { env: { FF_ASSET_LICENSE_GATE: "1" } };
const brainOk = async () => ({
  ok: true,
  text: JSON.stringify({ ok: true, prompt: "a small ceramic owl figurine", category: "critter" }),
});
const visionOk = async () => ({ ok: true, content: JSON.stringify({ ok: true }) });
const PNG_B64 = "iVBORw0KGgo=";
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);

function freshDb() { const db = new Database(":memory:"); up582(db); return db; }
function ownedRecord(db, userId = "victim") {
  return recordGenerationProvenance(db, {
    provider: "meshy", licenseClass: "owned", userId, glbBuffer: genuine,
  });
}
function jsonRes(body, status = 200) {
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: () => null }, json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

describe("D1 assetRef never substitutes for the generating seller", () => {
  it("copied assetRef + genuine bytes does not transfer the licence", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    assert.equal(bindGenerationProvenance(db, pid, { assetRef: "asset-1", userId: "victim" }), true);
    const asset = {
      meta: { generator: "meshy", gen3dProvenanceId: pid, assetRef: "asset-1", evoAssetId: "asset-1" },
      data: { kind: "mesh", glb_b64: b64(genuine) },
    };
    assert.equal(classifyProvenance(asset, {
      db, serverArtifact: asset, sellerId: "attacker", assetRef: "asset-1",
    }).licenseClass, "blocked_pending");
    assert.equal(marketplaceLicenseDenial(asset, {
      ...on, db, serverArtifact: asset, sellerId: "attacker", assetRef: "asset-1",
    })?.code, "LICENSE_BLOCKED_PENDING");
    // The generating seller still verifies.
    assert.equal(classifyProvenance(asset, {
      db, serverArtifact: asset, sellerId: "victim", assetRef: "asset-1",
    }).licenseClass, "owned");
  });

  it("bind with a copied assetRef cannot attach different bytes", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    assert.equal(bindGenerationProvenance(db, pid, { assetRef: "asset-1", userId: "victim" }), true);
    assert.equal(bindGenerationProvenance(db, pid, {
      assetRef: "asset-1", assetSha256: sha(other), userId: "attacker",
    }), false);
    const asset = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: b64(other) },
    };
    assert.equal(classifyProvenance(asset, {
      db, serverArtifact: asset, sellerId: "attacker", assetRef: "asset-1",
    }).licenseClass, "blocked_pending");
  });

  it("owned verification requires a seller identity", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    const asset = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: b64(genuine) },
    };
    assert.equal(classifyProvenance(asset, { db, serverArtifact: asset }).licenseClass,
      "blocked_pending");
  });
});

describe("D2 conflicting byte fields are ambiguous, never first-field wins", () => {
  it("genuine first field + different delivered field is blocked", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    for (const data of [
      { kind: "mesh", glb_b64: b64(genuine), contentB64: b64(other) },
      { kind: "mesh", glb_b64: b64(genuine), payload: { meshData: `data:model/gltf-binary;base64,${b64(other)}` } },
      { kind: "mesh", glb_b64: b64(genuine), attachment: { bytes: [...other] } },
    ]) {
      const asset = { meta: { generator: "meshy", gen3dProvenanceId: pid }, data };
      assert.equal(classifyProvenance(asset, {
        db, serverArtifact: asset, sellerId: "victim",
      }).licenseClass, "blocked_pending", JSON.stringify(Object.keys(data)));
    }
  });

  it("genuine confined file + different inline bytes is blocked (and vice versa)", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cure3-"));
    try {
      const genuineFile = path.join(dir, "genuine.glb");
      const otherFile = path.join(dir, "other.glb");
      fs.writeFileSync(genuineFile, genuine);
      fs.writeFileSync(otherFile, other);
      const env = { CONCORD_ASSET_ROOTS: dir };
      for (const [filePath, inline] of [[genuineFile, other], [otherFile, genuine]]) {
        const asset = {
          meta: { generator: "meshy", gen3dProvenanceId: pid, filePath },
          data: { kind: "mesh", glb_b64: b64(inline) },
        };
        assert.equal(classifyProvenance(asset, {
          db, serverArtifact: asset, sellerId: "victim", env,
        }).licenseClass, "blocked_pending");
      }
      // Same bytes in file and inline still verifies.
      const same = {
        meta: { generator: "meshy", gen3dProvenanceId: pid, filePath: genuineFile },
        data: { kind: "mesh", glb_b64: b64(genuine) },
      };
      assert.equal(classifyProvenance(same, {
        db, serverArtifact: same, sellerId: "victim", env,
      }).licenseClass, "owned");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("server-supplied bytes conflicting with inline bytes is blocked", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    const asset = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: b64(other) },
    };
    assert.equal(classifyProvenance(asset, {
      db, serverArtifact: asset, sellerId: "victim", contentBytes: genuine,
    }).licenseClass, "blocked_pending");
  });
});

describe("D3 raw detection covers encodings and nesting", () => {
  it("blocked source with disguised raw bytes is refused in every shape", () => {
    const shapes = [
      { meta: { source: "meshy" }, data: { payload: { nested: { meshData: `data:model/gltf-binary;base64,${b64(other)}` } } } },
      { meta: { source: "meshy" }, data: { modelBytes: [...other] } },
      { meta: { source: "meshy" }, data: { attachment: { href: "https://cdn.example.test/model.glb?sig=1" } } },
      { meta: { source: "meshy", download: "model.fbx" }, data: {} },
      { meta: { origin: { source: "meshy" } }, data: { meshHex: other.toString("hex") } },
      { meta: { source: "meshy" }, data: { payload: JSON.stringify({ glb_b64: b64(other) }) } },
      { meta: { source: "mixamo" }, data: { bundle: [{ fileName: "character.fbx" }] } },
    ];
    for (const artifact of shapes) {
      const c = classifyProvenance(artifact);
      assert.equal(c.isRawAsset, true, JSON.stringify(artifact).slice(0, 120));
      assert.ok(marketplaceLicenseDenial(artifact, on), JSON.stringify(artifact).slice(0, 120));
    }
  });

  it("genuine bytes hash in data-uri, hex, array and base64url shapes", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    for (const data of [
      { kind: "mesh", glb_b64: `data:model/gltf-binary;base64,${b64(genuine)}` },
      { kind: "mesh", meshHex: genuine.toString("hex") },
      { kind: "mesh", modelBytes: [...genuine] },
      { kind: "mesh", glb_b64: genuine.toString("base64url") },
      { kind: "mesh", payload: { nested: { meshData: b64(genuine) } } },
    ]) {
      const asset = { meta: { generator: "meshy", gen3dProvenanceId: pid }, data };
      assert.equal(classifyProvenance(asset, {
        db, serverArtifact: asset, sellerId: "victim",
      }).licenseClass, "owned", JSON.stringify(data).slice(0, 100));
    }
  });
});

describe("D4 meta.owner is never an ownership source", () => {
  it("server marketplace paths do not derive owner/seller from meta", () => {
    const src = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
    assert.ok(!src.includes("dtu?.meta?.owner"), "meta.owner must not feed owner/seller derivation");
    assert.ok(!src.includes("seller: userId || dtu.meta?.createdBy"),
      "seller must not fall back to attacker-controlled createdBy");
  });
});

describe("D5 budget reservations settle on every path", () => {
  it("no-spend concept failures release the concept budget", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u-concept", db,
      env: { FAL_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl: async () => { throw new Error("must not fetch"); },
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
      conceptImage: async () => ({ ok: false, reason: "no_python_env" }),
      hfGenerate: async () => ({ ok: false, reason: "provider_error" }),
    });
    assert.equal(r.ok, false);
    assert.equal(usageCount(db, { scope: "concept_month", period: month(), userId: "" }), 0);
  });

  it("a no-spend HF outcome releases the HF budget", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      imageB64: PNG_B64, userId: "u-hf", db, env: { GEN3D_POLL_MS: "250" },
      fetchImpl: async () => { throw new Error("must not fetch"); },
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
      hfGenerate: async () => ({ ok: false, reason: "concept_required", spent: false }),
    });
    assert.equal(r.ok, false);
    assert.equal(usageCount(db, { scope: "hf_month", period: month(), userId: "" }), 0);
  });

  it("primary submit accepted (2xx) without a task id keeps the monthly budget", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u-accepted", db,
      env: { MESHY_API_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl: async () => jsonRes({ unexpected: true }, 202),
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(usageCount(db, { scope: "primary_month", period: month(), userId: "" }), 1);
  });

  it("fallback submit accepted (2xx) without queue urls keeps its budget", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      imageB64: PNG_B64, userId: "u-fal-accepted", db,
      env: { FAL_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl: async () => jsonRes({ unexpected: true }, 200),
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(usageCount(db, { scope: "fal_month", period: month(), userId: "" }), 1);
  });

  it("provider moderation rejection counts against the daily cap", async () => {
    const db = freshDb();
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.endsWith("/text-to-3d")) return jsonRes({ id: "task-1" }, 202);
      if (u.includes("/tasks/")) return jsonRes({ status: "FAILED", task_error: { message: "moderation: prohibited content" } });
      throw new Error(`unexpected ${u}`);
    };
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u-rejected", db,
      env: { MESHY_API_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl, sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "rejected");
    assert.equal(usageCount(db, { scope: "user_day", period: day(), userId: "u-rejected" }), 1);
  });

  it("anonymous bucket cannot claim user kind to spend primary", async () => {
    const db = freshDb();
    let meshyHits = 0;
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "anonymous", actorKind: "user", db,
      env: { MESHY_API_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl: async () => { meshyHits += 1; return jsonRes({ error: { message: "insufficient credits" } }, 402); },
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(meshyHits, 0);
    assert.ok(r.attempts.some((a) => a.provider === "meshy" && a.reason === "anonymous_primary_blocked"));
  });
});

describe("D6 provider reads are size-bounded", () => {
  it("an oversize HF result is refused, budget kept as spent", async () => {
    const db = freshDb();
    const big = Buffer.concat([genuine, Buffer.alloc(4096, 1)]);
    const r = await generate3dRemote({
      imageB64: PNG_B64, userId: "u-big-hf", db,
      env: { GEN3D_POLL_MS: "250", GEN3D_MAX_GLB_BYTES: "1024" },
      fetchImpl: async () => { throw new Error("must not fetch"); },
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
      hfGenerate: async () => ({ ok: true, glbBuffer: big }),
    });
    assert.equal(r.ok, false);
    assert.equal(usageCount(db, { scope: "hf_month", period: month(), userId: "" }), 1);
  });

  it("download streams with a cap instead of buffering unbounded", async () => {
    const db = freshDb();
    let cancelled = false;
    let arrayBufferCalled = false;
    const chunk = new Uint8Array(600).fill(1);
    chunk.set([0x67, 0x6c, 0x54, 0x46], 0);
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.endsWith("/text-to-3d")) return jsonRes({ id: "task-1" }, 202);
      if (u.includes("/tasks/")) {
        return jsonRes({ status: "SUCCEEDED", output: { model_urls: { glb: "https://cdn.example.test/model.glb" } } });
      }
      let reads = 0;
      return {
        ok: true, status: 200, headers: { get: () => null },
        body: {
          getReader: () => ({
            read: async () => (++reads > 10 ? { done: true } : { done: false, value: chunk }),
            cancel: async () => { cancelled = true; },
          }),
        },
        arrayBuffer: async () => { arrayBufferCalled = true; return new ArrayBuffer(6000); },
      };
    };
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u-big-dl", db,
      env: { MESHY_API_KEY: "test-key", GEN3D_POLL_MS: "250", GEN3D_MAX_GLB_BYTES: "1024" },
      fetchImpl, sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(arrayBufferCalled, false, "must stream-cap, not arrayBuffer()");
    assert.equal(cancelled, true, "reader cancelled once over cap");
  });

  it("providers expose a capped file read for HF outputs", async () => {
    const providers = await import("../lib/asset-gen/organic/providers.js");
    assert.equal(typeof providers.readFileCapped, "function");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cure3-hf-"));
    try {
      const small = path.join(dir, "small.glb");
      const big = path.join(dir, "big.glb");
      fs.writeFileSync(small, genuine);
      fs.writeFileSync(big, Buffer.concat([genuine, Buffer.alloc(4096, 1)]));
      assert.deepEqual(await providers.readFileCapped(small, 1024), genuine);
      await assert.rejects(() => providers.readFileCapped(big, 1024), /too_large/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
