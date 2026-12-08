// film-studios shot-generate / shot-generation-status (generation audit item 3)
//
// Video wiring into Film-Studios: per-shot generation inputs (prompt,
// duration, aspect, provider, model), the generated video attached to the
// shot, and a per-shot regenerate loop (each regeneration is a new take).
// The provider calls are stubbed at fetch — no live API calls — while the
// real film-studios handlers and the real video-gen dispatcher run.

import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerFilmStudiosActions from "../domains/filmstudios.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`film-studios.${name}`);
  assert.ok(fn, `film-studios.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerFilmStudiosActions(register); });

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

// ── Provider fetch stub ──────────────────────────────────────────────
// Captures every provider request (url, method, parsed body) and answers
// with canned provider responses. The Sora poll URL changes per
// regeneration so each take gets a distinct video URL.

let requests;
let soraPollCount;
let realFetch;

function stubResponse(body) {
  return { ok: true, status: 200, json: async () => body };
}

function installFetchStub() {
  requests = [];
  soraPollCount = 0;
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
    if (u.startsWith("https://api.openai.com/v1/videos/generations/") && method === "GET") {
      soraPollCount += 1;
      return stubResponse({
        status: "succeeded",
        assets: [{ video_url: `https://cdn.example.com/shot${soraPollCount}.mp4` }],
      });
    }
    if (u.includes("generativelanguage.googleapis.com") && u.includes(":generateVideo") && method === "POST") {
      return stubResponse({ name: "operations/veo_op_1" });
    }
    if (u.includes("generativelanguage.googleapis.com") && u.includes("operations") && method === "GET") {
      return stubResponse({
        done: true,
        response: { generatedVideos: [{ video: { uri: "https://cdn.example.com/veo1.mp4" } }] },
      });
    }
    if (u === "https://api.dev.runwayml.com/v1/text_to_video" && method === "POST") {
      return stubResponse({ id: "runway_task_1" });
    }
    if (u.startsWith("https://api.dev.runwayml.com/v1/tasks/") && method === "GET") {
      return stubResponse({ status: "SUCCEEDED", output: ["https://cdn.example.com/runway1.mp4"] });
    }
    throw new Error(`unexpected provider fetch: ${method} ${u}`);
  };
}

beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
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

function newProject(ctx = ctxA) {
  const r = call("project-create", ctx, { title: "The Long Cut", format: "feature" });
  assert.equal(r.ok, true);
  return r.result.project.id;
}

function newScene(pid, overrides = {}) {
  const r = call("scene-add", ctxA, {
    projectId: pid, intExt: "INT", location: "Diner", timeOfDay: "DAY", ...overrides,
  });
  assert.equal(r.ok, true);
  return r.result.scene.id;
}

function newShot(sid, overrides = {}) {
  const r = call("shot-add", ctxA, {
    sceneId: sid, size: "CU", angle: "low", movement: "dolly",
    description: "A waitress slides a plate across the counter.", ...overrides,
  });
  assert.equal(r.ok, true);
  return r.result.shot.id;
}

function getShot(sid, shotId) {
  const list = call("shot-list", ctxA, { sceneId: sid });
  assert.equal(list.ok, true);
  return list.result.shots.find((s) => s.id === shotId);
}

describe("film-studios.shot-generate (generation audit item 3)", () => {
  it("fails honestly with no API key and records the failure on the shot", async () => {
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    const r = await call("shot-generate", ctxA, { shotId });
    assert.equal(r.ok, false);
    assert.equal(r.error, "missing_openai_key");
    const shot = getShot(sid, shotId);
    assert.equal(shot.generation.status, "failed");
    assert.equal(shot.generation.error, "missing_openai_key");
    assert.equal(shot.generation.jobId, null);
  });

  it("starts a job and stores the shot-level inputs on the shot", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    const r = await call("shot-generate", ctxA, { shotId });
    assert.equal(r.ok, true);
    assert.equal(typeof r.result.jobId, "string");
    assert.equal(r.result.status, "pending");
    assert.equal(r.result.provider, "sora");
    assert.equal(r.result.duration, 8);
    assert.equal(r.result.aspect, "16:9");
    const shot = getShot(sid, shotId);
    assert.equal(shot.generation.jobId, r.result.jobId);
    assert.equal(shot.generation.status, "pending");
    assert.equal(shot.generation.provider, "sora");
    // The prompt is built from the shot: slugline + cinematic descriptors + description.
    assert.match(shot.generation.prompt, /INT\. Diner - DAY/);
    assert.match(shot.generation.prompt, /CU/);
    assert.match(shot.generation.prompt, /low/);
    assert.match(shot.generation.prompt, /dolly/);
    assert.match(shot.generation.prompt, /waitress slides a plate/);
  });

  it("maps aspect to the provider-correct opts fields (not the ignored video.generate names)", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    const r = await call("shot-generate", ctxA, { shotId, aspect: "9:16", duration: 12 });
    assert.equal(r.ok, true);
    assert.equal(r.result.aspect, "9:16");
    assert.equal(r.result.duration, 12);
    const start = requests.find((q) => q.method === "POST" && q.url === "https://api.openai.com/v1/videos/generations");
    assert.ok(start, "Sora start request was made");
    // Sora reads opts.duration and opts.size — video.generate's
    // duration_seconds / aspect_ratio are silently ignored by the provider.
    assert.equal(start.body.n_seconds, 12);
    assert.equal(start.body.size, "576x1024");
    assert.equal(start.body.duration_seconds, undefined);
    assert.equal(start.body.aspect_ratio, undefined);
  });

  it("maps aspect for Veo and Runway too", async () => {
    process.env.GOOGLE_API_KEY = "test-google-key";
    process.env.RUNWAY_API_KEY = "test-runway-key";
    const pid = newProject();
    const sid = newScene(pid);
    const veoShot = newShot(sid);
    const rVeo = await call("shot-generate", ctxA, { shotId: veoShot, provider: "veo", aspect: "9:16", duration: 12 });
    assert.equal(rVeo.ok, true);
    const veoStart = requests.find((q) => q.method === "POST" && q.url.includes(":generateVideo"));
    assert.ok(veoStart, "Veo start request was made");
    assert.equal(veoStart.body.config.aspectRatio, "9:16");
    assert.equal(veoStart.body.config.durationSeconds, 8); // Veo caps at 8s
    const runwayShot = newShot(sid);
    const rRun = await call("shot-generate", ctxA, { shotId: runwayShot, provider: "runway", aspect: "9:16", duration: 12 });
    assert.equal(rRun.ok, true);
    const runStart = requests.find((q) => q.method === "POST" && q.url === "https://api.dev.runwayml.com/v1/text_to_video");
    assert.ok(runStart, "Runway start request was made");
    assert.equal(runStart.body.ratio, "720:1280");
    assert.equal(runStart.body.duration, 10); // Runway caps at 10s
  });

  it("clamps duration, defaults aspect and provider, and falls back on bad values", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    const r = await call("shot-generate", ctxA, { shotId, duration: 120, aspect: "banana", provider: "nope" });
    assert.equal(r.ok, true);
    assert.equal(r.result.duration, 60);
    assert.equal(r.result.aspect, "16:9");
    assert.equal(r.result.provider, "sora");
  });

  it("builds the prompt from an explicit prompt plus the shot's framing", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    const r = await call("shot-generate", ctxA, { shotId, prompt: "Rain streaks the window." });
    assert.equal(r.ok, true);
    assert.match(r.result.prompt, /INT\. Diner - DAY/);
    assert.match(r.result.prompt, /CU/);
    assert.match(r.result.prompt, /Rain streaks the window/);
  });

  it("fails on an unknown shot", async () => {
    const r = await call("shot-generate", ctxA, { shotId: "sht_nope" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "shot not found");
  });
});

describe("film-studios.shot-generation-status and the regenerate loop", () => {
  it("completes the job, stores the video URL, and records a take", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    const gen = await call("shot-generate", ctxA, { shotId });
    assert.equal(gen.ok, true);
    const st = await call("shot-generation-status", ctxA, { shotId });
    assert.equal(st.ok, true);
    assert.equal(st.result.generation.status, "completed");
    assert.equal(st.result.generation.videoUrl, "https://cdn.example.com/shot1.mp4");
    assert.equal(st.result.generation.takes.length, 1);
    assert.equal(st.result.generation.takes[0].videoUrl, "https://cdn.example.com/shot1.mp4");
  });

  it("regenerating appends a second take and keeps the first", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    await call("shot-generate", ctxA, { shotId });
    await call("shot-generation-status", ctxA, { shotId });
    const regen = await call("shot-generate", ctxA, { shotId, prompt: "The plate slides slower, steam curling." });
    assert.equal(regen.ok, true);
    assert.match(regen.result.prompt, /steam curling/);
    const st2 = await call("shot-generation-status", ctxA, { shotId });
    assert.equal(st2.result.generation.status, "completed");
    assert.equal(st2.result.generation.videoUrl, "https://cdn.example.com/shot2.mp4");
    assert.equal(st2.result.generation.takes.length, 2);
    assert.equal(st2.result.generation.takes[0].videoUrl, "https://cdn.example.com/shot1.mp4");
    assert.equal(st2.result.generation.takes[1].videoUrl, "https://cdn.example.com/shot2.mp4");
  });

  it("reuses the shot's stored inputs when regenerating without overrides", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    await call("shot-generate", ctxA, { shotId, aspect: "9:16", duration: 12 });
    await call("shot-generation-status", ctxA, { shotId });
    const before = requests.length;
    const regen = await call("shot-generate", ctxA, { shotId });
    assert.equal(regen.ok, true);
    assert.equal(regen.result.aspect, "9:16");
    assert.equal(regen.result.duration, 12);
    const start = requests.slice(before).find((q) => q.method === "POST");
    assert.equal(start.body.size, "576x1024");
  });

  it("carries the generation on the storyboard frames", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    await call("shot-generate", ctxA, { shotId });
    await call("shot-generation-status", ctxA, { shotId });
    const board = call("shot-board-sequence", ctxA, { sceneId: sid });
    assert.equal(board.ok, true);
    assert.equal(board.result.frames.length, 1);
    assert.equal(board.result.frames[0].generation.status, "completed");
    assert.equal(board.result.frames[0].generation.videoUrl, "https://cdn.example.com/shot1.mp4");
    assert.equal(board.result.frames[0].shotId, shotId);
  });

  it("fails with no generation on the shot", async () => {
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    const r = await call("shot-generation-status", ctxA, { shotId });
    assert.equal(r.ok, false);
    assert.equal(r.error, "no_generation");
  });

  it("does not re-poll once the job is completed", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const pid = newProject();
    const sid = newScene(pid);
    const shotId = newShot(sid);
    await call("shot-generate", ctxA, { shotId });
    await call("shot-generation-status", ctxA, { shotId });
    const before = requests.length;
    const again = await call("shot-generation-status", ctxA, { shotId });
    assert.equal(again.ok, true);
    assert.equal(again.result.generation.status, "completed");
    assert.equal(requests.length, before);
  });
});
