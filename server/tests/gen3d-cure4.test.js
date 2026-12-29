// Cure-4 pins: non-GLB raw formats under alternate carriers, bounded-walk
// truncation failing closed, type/extension disguise, budget minutiae.
// All fixtures are TEST-labelled synthetic bytes; network is mocked.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";

import {
  generate3dRemote, recordGenerationProvenance, usageCount,
} from "../lib/asset-gen/organic/remote-3d.js";
import { classifyProvenance, marketplaceLicenseDenial } from "../lib/asset-license-gate.js";
import { publishArtifact, purchaseArtifact } from "../economy/creative-marketplace.js";
import { up as up563 } from "../migrations/563_gen3d_usage.js";

const genuine = Buffer.from("glTF\x02\x00\x00\x00TEST-genuine-bytes");
const other = Buffer.from("glTF\x02\x00\x00\x00TEST-different-bytes!");
const FORMATS = {
  fbx: Buffer.concat([Buffer.from("Kaydara FBX Binary  \x00\x1a\x00TEST"), Buffer.alloc(64, 7)]),
  obj: Buffer.from("# TEST\nmtllib test.mtl\no Cube\nv 0 0 0\nv 1 0 0\nv 1 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\n"),
  stlAscii: Buffer.from("solid TEST\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n   vertex 1 1 0\n  endloop\n endfacet\nendsolid TEST\n"),
  stlBinary: (() => { const b = Buffer.alloc(84 + 50); b.write("TEST binary stl", 0); b.writeUInt32LE(1, 80); return b; })(),
};
const ENCODINGS = {
  b64: (b) => b.toString("base64"),
  hex: (b) => b.toString("hex"),
  bytes: (b) => [...b],
  raw: (b) => b.toString("latin1"),
  dataUri: (b) => `data:application/octet-stream;base64,${b.toString("base64")}`,
};
const CARRIERS = ["meshData", "payload", "attachment", "modelData", "blob", "fileData"];
const on = { env: { FF_ASSET_LICENSE_GATE: "1" } };
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);
const brainOk = async () => ({
  ok: true,
  text: JSON.stringify({ ok: true, prompt: "a small ceramic owl figurine", category: "critter" }),
});
const visionOk = async () => ({ ok: true, content: JSON.stringify({ ok: true }) });
const PNG_B64 = "iVBORw0KGgo=";

function freshDb() { const db = new Database(":memory:"); up563(db); return db; }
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
const byteObject = (b) => { const o = {}; [...b].forEach((v, i) => { o[i] = v; }); return o; };

describe("M1 non-GLB raw formats are visible under every carrier/encoding", () => {
  it("restrictive source + FBX/OBJ/STL under alternate carriers is refused (120 shapes)", () => {
    let checked = 0;
    for (const [fname, bytes] of Object.entries(FORMATS)) {
      for (const carrier of CARRIERS) {
        for (const [ename, encode] of Object.entries(ENCODINGS)) {
          const art = { meta: { source: "mixamo" }, data: { [carrier]: encode(bytes) } };
          const c = classifyProvenance(art);
          assert.equal(c.isRawAsset, true, `${fname}/${carrier}/${ename}`);
          assert.equal(marketplaceLicenseDenial(art, on)?.code,
            "LICENSE_IN_GAME_ONLY", `${fname}/${carrier}/${ename}`);
          checked++;
        }
      }
    }
    assert.equal(checked, 120);
  });

  it("genuine owned GLB + a second payload under a model-ish carrier never verifies", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    for (const carrier of CARRIERS) {
      const art = {
        meta: { generator: "meshy", gen3dProvenanceId: pid },
        data: { kind: "mesh", glb_b64: genuine.toString("base64"), [carrier]: FORMATS.fbx.toString("base64") },
      };
      assert.equal(classifyProvenance(art, { db, serverArtifact: art, sellerId: "victim" }).licenseClass,
        "blocked_pending", carrier);
      assert.ok(marketplaceLicenseDenial(art, { ...on, db, serverArtifact: art, sellerId: "victim" }), carrier);
    }
    // Decodable unknown binary under a model-ish carrier is a candidate too.
    const unknown = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c]);
    const art = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: genuine.toString("base64"), payload: unknown.toString("base64") },
    };
    assert.equal(classifyProvenance(art, { db, serverArtifact: art, sellerId: "victim" }).licenseClass,
      "blocked_pending");
    // Nested under a B64_FIELDS carrier key, the payload is explicit.
    const nested = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: genuine.toString("base64"), contentB64: { nested: other.toString("base64") } },
    };
    assert.equal(classifyProvenance(nested, { db, serverArtifact: nested, sellerId: "victim" }).licenseClass,
      "blocked_pending");
    // The genuine bytes alone under an alternate carrier still verify.
    const alone = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", meshData: genuine.toString("base64") },
    };
    assert.equal(classifyProvenance(alone, { db, serverArtifact: alone, sellerId: "victim" }).licenseClass,
      "owned");
  });
});

describe("M2 bounded walk fails closed, never silently truncates", () => {
  it("conflict at depth 16 is ambiguous blocked_pending", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    let deep = { meshData: FORMATS.fbx.toString("base64") };
    for (let i = 0; i < 16; i++) deep = { nest: deep };
    const art = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: genuine.toString("base64"), ...deep },
    };
    const c = classifyProvenance(art, { db, serverArtifact: art, sellerId: "victim" });
    assert.equal(c.licenseClass, "blocked_pending");
    assert.equal(c.ambiguous, true);
    assert.ok(marketplaceLicenseDenial(art, { ...on, db, serverArtifact: art, sellerId: "victim" }));
  });

  it("210k pad nodes before the conflict: blocked, single bounded walk", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    const art = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: {
        kind: "mesh", glb_b64: genuine.toString("base64"),
        pad: Array.from({ length: 210000 }, () => ({ a: 1 })),
        meshData: FORMATS.fbx.toString("base64"),
      },
    };
    const t0 = Date.now();
    const c = classifyProvenance(art, { db, serverArtifact: art, sellerId: "victim" });
    const elapsed = Date.now() - t0;
    assert.equal(c.licenseClass, "blocked_pending");
    assert.equal(c.ambiguous, true);
    assert.ok(elapsed < 10000, `single-walk scan took ${elapsed}ms`);
  });

  it("byte-object payloads are recognised; malformed ones fail closed on a claim", () => {
    const db = freshDb();
    const pid = ownedRecord(db);
    const conflict = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: genuine.toString("base64"), meshData: byteObject(FORMATS.fbx) },
    };
    assert.equal(classifyProvenance(conflict, { db, serverArtifact: conflict, sellerId: "victim" }).licenseClass,
      "blocked_pending");
    const rawOnly = { meta: { source: "mixamo" }, data: { meshData: byteObject(genuine) } };
    assert.equal(classifyProvenance(rawOnly).isRawAsset, true);
    assert.equal(marketplaceLicenseDenial(rawOnly, on)?.code, "LICENSE_IN_GAME_ONLY");
    // Genuine bytes as a byte-object verify.
    const genuineObj = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", meshData: byteObject(genuine) },
    };
    assert.equal(classifyProvenance(genuineObj, { db, serverArtifact: genuineObj, sellerId: "victim" }).licenseClass,
      "owned");
    // Malformed (sparse) byte-object in a claiming artifact: ambiguous.
    const malformed = byteObject(FORMATS.fbx);
    delete malformed[3];
    const claim = {
      meta: { generator: "meshy", gen3dProvenanceId: pid },
      data: { kind: "mesh", glb_b64: genuine.toString("base64"), meshData: malformed },
    };
    const c = classifyProvenance(claim, { db, serverArtifact: claim, sellerId: "victim" });
    assert.equal(c.licenseClass, "blocked_pending");
    assert.equal(c.ambiguous, true);
    assert.ok(marketplaceLicenseDenial(claim, { ...on, db, serverArtifact: claim, sellerId: "victim" }));
  });
});

describe("M3 declared type/extension never disguises actual bytes", () => {
  it("mixamo meshData FBX typed image and contentBytes FBX kind image are refused", () => {
    const a = { meta: { source: "mixamo" }, data: { type: "image", meshData: FORMATS.fbx.toString("base64") } };
    assert.equal(classifyProvenance(a).isRawAsset, true);
    assert.equal(marketplaceLicenseDenial(a, on)?.code, "LICENSE_IN_GAME_ONLY");
    const b = { meta: { source: "meshy" }, data: { kind: "image" } };
    const c = classifyProvenance(b, { contentBytes: FORMATS.fbx, needContentHash: true });
    assert.equal(c.isRawAsset, true);
    assert.equal(c.rawFormat, "fbx");
    assert.ok(marketplaceLicenseDenial(b, { ...on, contentBytes: FORMATS.fbx }));
    // Restrictive + unrecognised binary server bytes, declared image: raw.
    const unknown = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
    assert.equal(classifyProvenance(b, { contentBytes: unknown, needContentHash: true }).isRawAsset, true);
    // A real PNG under a restrictive source is a creation, not the raw file.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
    assert.equal(classifyProvenance(b, { contentBytes: png, needContentHash: true }).isRawAsset, false);
  });

  it("confined GLB named preview.png, type image, source meshy: publish and purchase refused", () => {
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
    db.prepare("INSERT INTO users (id) VALUES ('creator1'), ('buyer1')").run();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cure4-"));
    const disguised = path.join(dir, "preview.png");
    fs.writeFileSync(disguised, genuine); // GLB bytes, image name
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const realPng = path.join(dir, "render.png");
    fs.writeFileSync(realPng, png);
    const prev = {
      roots: process.env.CONCORD_ASSET_ROOTS, gate: process.env.FF_ASSET_LICENSE_GATE,
      stores: process.env.CONCORDIA_FF_ECON_STORES, money: process.env.CONCORD_MONEY_LIVE,
    };
    process.env.CONCORD_ASSET_ROOTS = dir;
    process.env.FF_ASSET_LICENSE_GATE = "1";
    process.env.CONCORDIA_FF_ECON_STORES = "1";
    delete process.env.CONCORD_MONEY_LIVE;
    try {
      const base = {
        creatorId: "creator1", type: "image", title: "TEST preview",
        description: "TEST ".repeat(30), price: 10,
        fileHash: sha(genuine), fileSize: genuine.length,
        creative: { source: "meshy" },
      };
      const pub = publishArtifact(db, { ...base, filePath: disguised });
      assert.equal(pub.ok, false, JSON.stringify(pub));
      assert.equal(pub.code, "LICENSE_BLOCKED_PENDING");
      // A pre-existing disguised listing is refused at purchase too.
      db.prepare(`INSERT INTO creative_artifacts
        (id, creator_id, type, title, file_path, file_size, file_hash,
         license_type, license_json, marketplace_status, price, tags_json)
        VALUES ('ca_disguised', 'creator1', 'image', 'TEST disguised', ?, ?, ?,
         'standard', ?, 'active', 10, '[]')`)
        .run(disguised, genuine.length, sha(genuine),
          JSON.stringify({ source: "meshy", type: "image", serverContentHash: sha(genuine) }));
      const buy = purchaseArtifact(db, { buyerId: "buyer1", artifactId: "ca_disguised" });
      assert.equal(buy.ok, false, JSON.stringify(buy));
      assert.equal(buy.code, "LICENSE_BLOCKED_PENDING");
      // A genuine PNG render from the same source still publishes.
      const okPub = publishArtifact(db, {
        ...base, filePath: realPng, fileHash: sha(png), fileSize: png.length,
      });
      assert.equal(okPub.ok, true, JSON.stringify(okPub));
    } finally {
      for (const [k, v] of [["CONCORD_ASSET_ROOTS", prev.roots],
        ["FF_ASSET_LICENSE_GATE", prev.gate], ["CONCORDIA_FF_ECON_STORES", prev.stores],
        ["CONCORD_MONEY_LIVE", prev.money]]) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("minutiae: budget settlement on rejected/throw/402 paths", () => {
  it("HF rejection keeps the daily slot like meshy/fal rejections", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      imageB64: PNG_B64, userId: "u-hf-rej", db, env: { GEN3D_POLL_MS: "250" },
      fetchImpl: async () => { throw new Error("must not fetch"); },
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
      hfGenerate: async () => ({ ok: false, reason: "rejected" }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "rejected");
    assert.equal(usageCount(db, { scope: "user_day", period: day(), userId: "u-hf-rej" }), 1);
  });

  it("submit network throw keeps the monthly reservation (spend unknown)", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u-throw", db,
      env: { MESHY_API_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl: async () => { throw new Error("socket reset"); },
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(usageCount(db, { scope: "primary_month", period: month(), userId: "" }), 1);
  });

  it("fal 402 with queue URLs in the body does not count as spend", async () => {
    const db = freshDb();
    const r = await generate3dRemote({
      imageB64: PNG_B64, userId: "u-fal402", db,
      env: { FAL_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl: async () => jsonRes({
        error: { message: "insufficient credits" },
        status_url: "https://queue.fal.run/s", response_url: "https://queue.fal.run/r",
      }, 402),
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(usageCount(db, { scope: "fal_month", period: month(), userId: "" }), 0);
  });

  it("fetchJson cancels an oversize declared body; no-reader download is bounded", async () => {
    const db = freshDb();
    let cancelled = false;
    const r = await generate3dRemote({
      prompt: "a wooden chair", userId: "u-bigjson", db,
      env: { MESHY_API_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl: async () => ({
        ok: false, status: 402,
        headers: { get: (n) => (n === "content-length" ? String(2 * 1024 * 1024) : null) },
        body: { cancel: async () => { cancelled = true; }, getReader: () => { throw new Error("must cancel, not read"); } },
        json: async () => ({}), text: async () => "",
        arrayBuffer: async () => new ArrayBuffer(0),
      }),
      sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r.ok, false);
    assert.equal(cancelled, true);

    const db2 = freshDb();
    let arrayBufferCalled = false;
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.endsWith("/text-to-3d")) return jsonRes({ id: "task-1" }, 202);
      if (u.includes("/tasks/")) {
        return jsonRes({ status: "SUCCEEDED", output: { model_urls: { glb: "https://cdn.example.test/model.glb" } } });
      }
      return {
        ok: true, status: 200, headers: { get: () => null },
        arrayBuffer: async () => { arrayBufferCalled = true; return new ArrayBuffer(16); },
      };
    };
    const r2 = await generate3dRemote({
      prompt: "a wooden chair", userId: "u-noreader", db: db2,
      env: { MESHY_API_KEY: "test-key", GEN3D_POLL_MS: "250" },
      fetchImpl, sleep: async () => {}, brainChat: brainOk, callVision: visionOk,
    });
    assert.equal(r2.ok, false);
    assert.equal(arrayBufferCalled, false, "unbounded no-reader body must not be buffered");
  });
});
