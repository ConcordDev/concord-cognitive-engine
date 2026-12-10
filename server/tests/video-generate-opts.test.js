// video.generate opts follow-up (generation audit item 3 finding, fixed in item 4)
//
// video.generate passed opts {duration_seconds, aspect_ratio, model} to
// startVideoGeneration — but NONE of the providers read those fields:
// Sora reads opts.duration + opts.size, Veo reads opts.duration +
// opts.aspectRatio, Runway reads opts.duration + opts.ratio. So a
// duration/aspect a caller asked for was silently ignored and provider
// defaults always won. The fix maps duration_seconds -> duration and
// aspect_ratio -> the provider-correct size/aspectRatio/ratio fields
// (the same mapping film-studios shot-generate uses).
//
// These tests drive the real video domain handlers and the real video-gen
// dispatcher, with only the provider network stubbed at fetch — no live
// API calls. Each test fails on main (the request body carries
// duration_seconds/aspect_ratio, which no provider reads) and passes
// with the fix.

import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerVideoActions from "../domains/video.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
async function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`video.${name}`);
  assert.ok(fn, `video.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerVideoActions(register); });

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

// ── Provider fetch stub ──────────────────────────────────────────────

let requests;
let realFetch;

function stubResponse(body) {
  return { ok: true, status: 200, json: async () => body };
}

function installFetchStub() {
  requests = [];
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch (_e) { body = null; }
    requests.push({ url: String(url), method, body });
    const u = String(url);
    if (u === "https://api.openai.com/v1/videos/generations" && method === "POST") {
      return stubResponse({ id: "vid_prov_1", status: "pending" });
    }
    if (u.includes("generativelanguage.googleapis.com") && u.includes(":generateVideo") && method === "POST") {
      return stubResponse({ name: "operations/veo_op_1" });
    }
    if (u === "https://api.dev.runwayml.com/v1/text_to_video" && method === "POST") {
      return stubResponse({ id: "runway_task_1" });
    }
    throw new Error(`unexpected provider fetch: ${method} ${u}`);
  };
}

beforeEach(() => {
  installFetchStub();
  delete process.env.OPENAI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.RUNWAY_API_KEY;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.RUNWAY_API_KEY;
});

function soraRequest() {
  return requests.find((r) => r.url === "https://api.openai.com/v1/videos/generations" && r.method === "POST");
}
function veoRequest() {
  return requests.find((r) => r.url.includes(":generateVideo") && r.method === "POST");
}
function runwayRequest() {
  return requests.find((r) => r.url === "https://api.dev.runwayml.com/v1/text_to_video" && r.method === "POST");
}

describe("video.generate passes the opts fields the providers actually read", () => {
  it("Sora: duration_seconds/aspect_ratio reach the provider as n_seconds/size", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const r = await call("generate", ctxA, {
      prompt: "A lighthouse at dusk",
      provider: "sora",
      duration_seconds: 12,
      aspect_ratio: "9:16",
    });
    assert.equal(r.ok, true);
    const req = soraRequest();
    assert.ok(req, "expected a Sora start request");
    assert.equal(req.body.n_seconds, 12);
    assert.equal(req.body.size, "576x1024");
    assert.equal("duration_seconds" in req.body, false);
    assert.equal("aspect_ratio" in req.body, false);
  });

  it("Veo: duration_seconds/aspect_ratio reach the provider as durationSeconds/aspectRatio", async () => {
    process.env.GOOGLE_API_KEY = "test-google-key";
    const r = await call("generate", ctxA, {
      prompt: "A lighthouse at dusk",
      provider: "veo",
      duration_seconds: 12,
      aspect_ratio: "9:16",
    });
    assert.equal(r.ok, true);
    const req = veoRequest();
    assert.ok(req, "expected a Veo start request");
    assert.equal(req.body.config.durationSeconds, 8); // Veo caps at 8
    assert.equal(req.body.config.aspectRatio, "9:16");
    assert.equal("duration_seconds" in req.body, false);
    assert.equal("aspect_ratio" in req.body, false);
    assert.equal("duration_seconds" in (req.body.config || {}), false);
    assert.equal("aspect_ratio" in (req.body.config || {}), false);
  });

  it("Runway: duration_seconds/aspect_ratio reach the provider as duration/ratio", async () => {
    process.env.RUNWAY_API_KEY = "test-runway-key";
    const r = await call("generate", ctxA, {
      prompt: "A lighthouse at dusk",
      provider: "runway",
      duration_seconds: 12,
      aspect_ratio: "9:16",
    });
    assert.equal(r.ok, true);
    const req = runwayRequest();
    assert.ok(req, "expected a Runway start request");
    assert.equal(req.body.duration, 10); // Runway caps at 10
    assert.equal(req.body.ratio, "720:1280");
    assert.equal("duration_seconds" in req.body, false);
    assert.equal("aspect_ratio" in req.body, false);
  });

  it("defaults: bare generate honours the 8s / 16:9 defaults through provider fields", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const r = await call("generate", ctxA, { prompt: "A lighthouse at dusk" });
    assert.equal(r.ok, true);
    const req = soraRequest();
    assert.ok(req, "expected a Sora start request");
    assert.equal(req.body.n_seconds, 8);
    assert.equal(req.body.size, "1024x576");
  });
});
