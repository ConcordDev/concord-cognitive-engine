// art.generate — generation-audit item (2): style/seed/size/aspect inputs
// and edit-back (the image lands on the canvas as a layer).
//
// Drives the REAL art.generate handler against a LOCAL gen server
// (startGen, same shape as pollinations-image-provider.test.js) so the
// prompt/seed/width/height the handler actually sends are asserted on
// the wire, and the layer the handler places is asserted in the artwork
// state. No network beyond localhost, no GPU.
//
// These tests FAIL on main (before item 2): art.generate ignores
// style/size/aspect/artworkId, so the /concept body carries no style
// phrase and square 768x768 dimensions, and no layer is ever placed.

import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import registerArtActions from "../domains/art.js";

const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) {
  assert.equal(domain, "art", `unexpected domain: ${domain}`);
  ACTIONS.set(name, fn);
}
// Mirror the live dispatch: handler(ctx, virtualArtifact, input) with
// virtualArtifact.data = input.
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`art.${name} not registered`);
  const virtualArtifact = { id: null, title: null, domain: "art", type: "domain_action", data: input || {}, meta: {} };
  return fn(ctx, virtualArtifact, input || {});
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

// Local gen server: records every /concept body so the test asserts what
// the handler actually sent to the image service.
let conceptBodies = [];
function startGen() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        let out;
        if (req.url === "/health") out = { ok: true, weights: { flux_schnell: true } };
        else {
          const parsed = body ? JSON.parse(body) : null;
          conceptBodies.push(parsed);
          out = { ok: true, png_b64: PNG_1X1, seconds: 0.1 };
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out));
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

const saved = { gen: process.env.CONCORD_GEN_URL, data: process.env.DATA_DIR, keep: process.env.CONCORD_GPU_ART_KEEP };
let srv;
let dataDir;
before(async () => {
  registerArtActions(registerLensAction);
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "art-gen-"));
  process.env.DATA_DIR = dataDir;
  process.env.CONCORD_GPU_ART_KEEP = "5";
  srv = await startGen();
  process.env.CONCORD_GEN_URL = `http://127.0.0.1:${srv.address().port}`;
});
after(() => {
  srv.close();
  for (const [k, v] of [["CONCORD_GEN_URL", saved.gen], ["DATA_DIR", saved.data], ["CONCORD_GPU_ART_KEEP", saved.keep]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  conceptBodies = [];
});

async function makeArtwork(width = 1280, height = 800) {
  const r = await call("artwork-create", ctxA, { title: "Test canvas", width, height, background: "#ffffff" });
  assert.equal(r.ok, true, `artwork-create failed: ${r.error || ""}`);
  return r.result.artwork;
}

describe("art.generate — style/seed/size/aspect (generation audit item 2)", () => {
  it("applies a style to the prompt sent to the image server", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", style: "Watercolor" });
    assert.equal(r.ok, true, `generate failed: ${r.error || r.result?.error || ""}`);
    assert.equal(conceptBodies.length, 1);
    assert.match(conceptBodies[0].prompt, /a lighthouse/);
    assert.match(conceptBodies[0].prompt, /Watercolor/);
    assert.equal(r.result.style, "Watercolor");
    assert.match(r.result.effectivePrompt, /a lighthouse/);
    assert.match(r.result.effectivePrompt, /Watercolor/);
  });

  it("accepts a style name case-insensitively and returns the canonical name", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", style: "impressionism" });
    assert.equal(r.ok, true);
    assert.equal(r.result.style, "Impressionism");
    assert.match(conceptBodies[0].prompt, /Impressionism/);
  });

  it("an unknown style falls back to no style instead of failing", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", style: "Banana" });
    assert.equal(r.ok, true);
    assert.equal(r.result.style, null);
    assert.equal(conceptBodies[0].prompt, "a lighthouse");
  });

  it("passes the seed through and returns the seed used", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", seed: 42 });
    assert.equal(r.ok, true);
    assert.equal(conceptBodies[0].seed, 42);
    assert.equal(r.result.seed, 42);
  });

  it("aspect + size compute width/height (landscape 16:9 at 768)", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", aspect: "16:9", size: 768 });
    assert.equal(r.ok, true);
    assert.equal(conceptBodies[0].width, 768);
    assert.equal(conceptBodies[0].height, 432);
    assert.equal(r.result.width, 768);
    assert.equal(r.result.height, 432);
    assert.equal(r.result.aspect, "16:9");
  });

  it("aspect + size compute width/height (portrait 9:16 at 768)", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", aspect: "9:16", size: 768 });
    assert.equal(r.ok, true);
    assert.equal(conceptBodies[0].width, 432);
    assert.equal(conceptBodies[0].height, 768);
  });

  it("explicit width/height override aspect/size", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", aspect: "16:9", size: 768, width: 512, height: 512 });
    assert.equal(r.ok, true);
    assert.equal(conceptBodies[0].width, 512);
    assert.equal(conceptBodies[0].height, 512);
  });

  it("defaults are square 768 with a prompt-derived seed", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse" });
    assert.equal(r.ok, true);
    assert.equal(conceptBodies[0].width, 768);
    assert.equal(conceptBodies[0].height, 768);
    assert.equal(r.result.style, null);
    assert.ok(Number.isInteger(r.result.seed) && r.result.seed >= 0, "seed is a non-negative integer");
    // Same prompt, no seed → same derived seed (deterministic).
    const r2 = await call("generate", ctxA, { prompt: "a lighthouse" });
    assert.equal(r2.result.seed, r.result.seed);
  });

  it("an invalid aspect falls back to 1:1 instead of failing", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", aspect: "banana" });
    assert.equal(r.ok, true);
    assert.equal(conceptBodies[0].width, 768);
    assert.equal(conceptBodies[0].height, 768);
    assert.equal(r.result.aspect, "1:1");
  });

  it("a named size resolves to its long edge", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", aspect: "1:1", size: "large" });
    assert.equal(r.ok, true);
    assert.equal(conceptBodies[0].width, 1024);
    assert.equal(conceptBodies[0].height, 1024);
  });
});

describe("art.generate — edit-back: the image lands on the canvas as a layer", () => {
  it("places the generated image as a layer on the given artwork", async () => {
    const art = await makeArtwork(1280, 800);
    const r = await call("generate", ctxA, { prompt: "a lighthouse", artworkId: art.id });
    assert.equal(r.ok, true, `generate failed: ${r.error || ""}`);
    assert.equal(r.result.artworkId, art.id);
    assert.ok(r.result.layer, "result carries the placed layer");
    assert.equal(typeof r.result.layer.id, "string");
    const got = await call("artwork-get", ctxA, { id: art.id });
    assert.equal(got.result.artwork.layers.length, 2, "artwork gains exactly one layer");
    const layer = got.result.artwork.layers[1];
    assert.equal(layer.id, r.result.layer.id);
    assert.equal(layer.visible, true);
    assert.deepEqual(layer.strokes, []);
    assert.ok(layer.image, "the new layer carries the image");
    assert.ok(typeof layer.image.url === "string" && layer.image.url.startsWith("data:image/"), "image url is a loadable data URL");
    assert.equal(layer.image.width, 768);
    assert.equal(layer.image.height, 768);
    assert.match(layer.name, /Generated/);
  });

  it("the placed layer fits inside the artwork and preserves aspect", async () => {
    const art = await makeArtwork(1280, 800);
    const r = await call("generate", ctxA, { prompt: "a wide seascape", aspect: "16:9", size: 768, artworkId: art.id });
    assert.equal(r.ok, true);
    const got = await call("artwork-get", ctxA, { id: art.id });
    const layer = got.result.artwork.layers[1];
    const img = layer.image;
    assert.ok(img.x >= 0 && img.y >= 0, "image is inside the artwork");
    assert.ok(img.x + img.width <= 1280 && img.y + img.height <= 800, "image fits the artwork");
    assert.ok(Math.abs(img.width / img.height - 16 / 9) < 0.01, "aspect is preserved");
  });

  it("without an artworkId it returns the image only, as before", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse" });
    assert.equal(r.ok, true);
    assert.ok(r.result.url || r.result.imageB64, "image is returned");
    assert.equal(r.result.layer, undefined);
    const list = await call("artwork-list", ctxA, {});
    assert.equal(list.result.count, 0, "no artwork is created");
  });

  it("an unknown artworkId still returns the image, with a layer error", async () => {
    const r = await call("generate", ctxA, { prompt: "a lighthouse", artworkId: "art_does_not_exist" });
    assert.equal(r.ok, true, "the image is not lost because the artwork was not found");
    assert.ok(r.result.url || r.result.imageB64, "image is returned");
    assert.equal(r.result.layer, null);
    assert.match(String(r.result.layerError || ""), /artwork not found/);
  });
});
