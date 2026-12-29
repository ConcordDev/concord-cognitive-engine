// Chat-mode 3D timeout and routing.
// "Yes generate a 3d cad" once called generate_image and saved a raw abort
// sentence. These tests cover the catalog, the bounce, turn budgets, the
// plain-English errors, layout fallback, and the keep-alive flush. Remote
// provider behaviour itself is pinned in gen3d-remote.test.js; the image
// GPU health tests below cover the separate image path.

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import Database from "better-sqlite3";

import { CHAT_RESPOND_TOOLS } from "../lib/chat-tool-surface.js";
import { executeToolCall } from "../lib/chat-agent.js";
import { chatAgentRoute } from "../lib/chat/agent-route.js";
import { fallbackDesignCall, plain3dFailureReply, toolFor3dAsk } from "../lib/chat/route-3d-ask.js";
import { generate3dFromPrompt, THREE_D_TIMEOUT_REPLY } from "../lib/chat/generate-3d.js";
import { chatGenerationBudget, JSON_TURN_BUDGET_MS } from "../lib/chat/gen-budget.js";
import { composeToolTurnReply, isRecoverableToolFailure, sanitizeUserReply, scrubUserFacingToolNames, userFacingMeshReply } from "../lib/chat/tool-turn-reply.js";
import { visibleChatReply } from "../lib/chat-governance-leak.js";
import {
  assessGpuHealth,
  GEN_BUSY_WAIT_CAP_MS,
  GEN_HEALTH_TIMEOUT_MS,
  generatePollinationsImage,
  generateViaLocalGpu,
  GPU_BUSY_REPLY,
  IMAGE_TIMEOUT_REPLY,
  isGlb,
  isPngOrJpeg,
} from "../lib/pollinations-image.js";

const SERVER_JS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../server.js");

function chatExecuteToolCallSource() {
  const src = readFileSync(SERVER_JS, "utf8");
  const start = src.indexOf("const _executeToolCall = async");
  const end = src.indexOf("const _executeToolCalls = async");
  assert.ok(start > 0 && end > start);
  return src.slice(start, end);
}

describe("chat 3D tool routing", () => {
  it("offers conkay_design and generate_3d immediately before generate_image", () => {
    const names = CHAT_RESPOND_TOOLS.filter((t) => !t.operatorOnly).map((t) => t.name);
    const image = names.indexOf("generate_image");
    assert.equal(names[image - 1], "generate_3d");
    assert.equal(names[image - 2], "conkay_design");
    const src = readFileSync(SERVER_JS, "utf8");
    const block = src.slice(src.indexOf("const _toolSystemPrompt"), src.indexOf("const _DOMAIN_KW"));
    assert.match(block, /- conkay_design:/);
    assert.match(block, /- generate_3d:/);
    assert.match(block, /Do not answer those with generate_image/);
    const prompted = [...block.matchAll(/^- ([a-z0-9_]+):/gm)].map((m) => m[1]);
    assert.deepEqual(prompted, names);
  });

  it("passes the user prompt and a 120s concept budget into executeToolCall", () => {
    const body = chatExecuteToolCallSource();
    assert.match(body, /userPrompt:/);
    assert.match(body, /chatGenTimeoutMs:\s*120_000/);
    assert.match(body, /chatGenerationBudget/);
    assert.match(body, /chatGenDeadlineMs/);
    assert.match(body, /case "conkay_design":/);
    assert.match(body, /case "generate_3d":/);
    assert.match(body, /case "generate_image":/);
    assert.match(body, /_lensTool\(_toolCtx,/);
    assert.match(body, /_imageTool\(_toolCtx,/);
    assert.match(body, /_runtimeTool\(_toolCtx,/);
    assert.doesNotMatch(body, /_imageTool\(ctx,/);
    const src = readFileSync(SERVER_JS, "utf8");
    assert.match(src, /chatTurnStartedAt/);
    assert.match(src, /userFacingMeshReply/);
    assert.match(src, /scrubUserFacingToolNames/);
    assert.match(src, /reason !== "wants_3d"/);
    assert.match(src, /toolFor3dAsk/);
    assert.match(src, /userFacingGenerationError/);
    const routes = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../routes/chat.js"), "utf8");
    assert.match(routes, /chatTransport: "json"/);
    assert.match(routes, /chatTransport = "sse"/);
  });

  it("routes a 3d cad ask to the design agent path and to conkay_design", () => {
    assert.equal(chatAgentRoute("Yes generate a 3d cad"), "design");
    assert.equal(chatAgentRoute("generate a 3d cad"), "design");
    assert.equal(toolFor3dAsk("Yes generate a 3d cad").tool, "conkay_design");
    assert.equal(toolFor3dAsk("generate a 3d model of a dragon").tool, "generate_3d");
    assert.equal(toolFor3dAsk("make a 3d model of a phone stand").tool, "conkay_design");
  });

  it("bounces generate_image when the user asked for 3D, and only then", async () => {
    const bounced = await executeToolCall(
      { userPrompt: "Yes generate a 3d cad" },
      null,
      new Map(),
      { tool: "generate_image", params: { prompt: "a cad model" } },
    );
    assert.equal(bounced.ok, false);
    assert.equal(bounced.reason, "wants_3d");
    assert.match(bounced.retryHint, /generate_3d/);
  });
});

describe("image GPU timeout is plain English", () => {
  const saved = process.env.CONCORD_GEN_URL;
  after(() => {
    if (saved === undefined) delete process.env.CONCORD_GEN_URL;
    else process.env.CONCORD_GEN_URL = saved;
  });

  it("assessGpuHealth proceeds on {ok:true} and fails fast on busy or a non-FLUX model", () => {
    assert.equal(assessGpuHealth({ ok: true }).ok, true);
    assert.equal(assessGpuHealth({ ok: true, weights: { flux_schnell: true } }).ok, true);
    assert.equal(assessGpuHealth({ ok: true, model: "FLUX.1-schnell" }).ok, true);
    assert.equal(assessGpuHealth({ ok: true, busy: true }).reason, "gpu_busy");
    assert.equal(assessGpuHealth({ ok: true, status: "busy" }).reason, "gpu_busy");
    assert.equal(assessGpuHealth({ ok: true, model: "sdxl" }).reason, "gpu_wrong_model");
    assert.equal(assessGpuHealth(null).reason, "local_gpu_unreachable");
    assert.equal(assessGpuHealth({ ok: true, loading: true }).reason, "gpu_busy");
    assert.equal(assessGpuHealth({ ok: true, status: "loading" }).reason, "gpu_busy");
    assert.equal(assessGpuHealth({ ok: true, state: "warming" }).reason, "gpu_busy");
    assert.equal(assessGpuHealth({ ok: true, on_gpu: null }).ok, true);
    assert.equal(assessGpuHealth({ ok: true, on_gpu: "flux" }).ok, true);
    assert.equal(assessGpuHealth({ ok: true, busy: false, on_gpu: "trellis1" }).reason, "gpu_busy");
    assert.equal(assessGpuHealth({ ok: true, on_gpu: "trellis1" }).error, GPU_BUSY_REPLY);
    assert.ok(GEN_HEALTH_TIMEOUT_MS <= GEN_BUSY_WAIT_CAP_MS);
    assert.ok(GEN_HEALTH_TIMEOUT_MS <= 5_000);
    const sig = Buffer.from("iVBORw0KGgo=", "base64");
    assert.equal(isPngOrJpeg(sig), true);
    assert.equal(isPngOrJpeg(Buffer.from(GPU_BUSY_REPLY)), false);
    assert.equal(Buffer.from(GPU_BUSY_REPLY).length, 56);
    const glb = Buffer.alloc(12);
    glb.write("glTF", 0, "ascii");
    assert.equal(isGlb(glb), true);
    assert.equal(isGlb(Buffer.from(GPU_BUSY_REPLY)), false);
  });

  it("a short timeout does not save the raw abort text or fall back to Pollinations", async () => {
    let conceptHits = 0;
    const srv = await new Promise((resolve) => {
      const s = http.createServer((req, res) => {
        if (req.url === "/health") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        conceptHits += 1;
      });
      s.listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
      process.env.CONCORD_GEN_URL = `http://127.0.0.1:${srv.address().port}`;
      const r = await generateViaLocalGpu({ prompt: "a red cube", timeoutMs: 80 });
      assert.equal(r.ok, false);
      assert.equal(r.reason, "timeout");
      assert.equal(r.error, IMAGE_TIMEOUT_REPLY);
      assert.doesNotMatch(r.error, /aborted due to timeout/i);
      assert.equal(conceptHits, 1);
      const wrapped = await generatePollinationsImage({ prompt: "a red cube", timeoutMs: 80 });
      assert.equal(wrapped.ok, false);
      assert.equal(wrapped.reason, "timeout");
      assert.equal(wrapped.provider_attempted, "local_gpu_flux");
      assert.doesNotMatch(JSON.stringify(wrapped), /pollinations\.ai/);
      assert.doesNotMatch(String(wrapped.error), /aborted due to timeout/i);
    } finally {
      srv.closeAllConnections?.();
      srv.close();
    }
  });

  it("does not call /concept when the pod says it is busy or the wrong model is loaded", async () => {
    for (const health of [{ ok: true, busy: true }, { ok: true, model: "sdxl" }]) {
      let conceptHits = 0;
      const srv = await new Promise((resolve) => {
        const s = http.createServer((req, res) => {
          if (req.url !== "/health") conceptHits += 1;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(req.url === "/health" ? health : { ok: true, png_b64: "aa" }));
        });
        s.listen(0, "127.0.0.1", () => resolve(s));
      });
      try {
        process.env.CONCORD_GEN_URL = `http://127.0.0.1:${srv.address().port}`;
        const r = await generateViaLocalGpu({ prompt: "a red cube", timeoutMs: 5000 });
        assert.equal(r.ok, false);
        assert.ok(r.reason === "gpu_busy" || r.reason === "gpu_wrong_model");
        assert.doesNotMatch(r.error, /aborted due to timeout/i);
        assert.match(r.error, /Try again in a moment/);
        assert.equal(conceptHits, 0);
      } finally {
        srv.closeAllConnections?.();
        srv.close();
      }
    }
  });

  it("generate_3d failures are plain sentences, never raw abort text", async () => {
    const abort = new Error("The operation was aborted due to timeout");
    abort.name = "TimeoutError";
    const reply = composeToolTurnReply([{ tool: "generate_3d", ok: false, error: abort.message }]);
    assert.match(reply, /timed out before the model finished/);
    assert.doesNotMatch(reply, /aborted due to timeout/i);
    assert.doesNotMatch(reply, /\bgenerate_3d\b|\bconkay_design\b|\bgenerate_image\b/);
    assert.doesNotMatch(plain3dFailureReply({ ok: false, reason: "timeout", error: THREE_D_TIMEOUT_REPLY }), /busy/i);
    assert.match(
      plain3dFailureReply({ ok: false, reason: "daily_cap", error: "You've reached today's limit of 3 3D generations. Try again tomorrow." }),
      /today's limit/,
    );
  });
});

const IRON_MAN = "Yes generate a 3d cad of an iron man like robot";
const brainOk = async () => ({
  ok: true,
  text: JSON.stringify({ ok: true, prompt: "a small dragon figurine", category: "monster" }),
});
// No provider keys and no Hugging Face runtime: the honest not-configured /
// provider-unavailable path, with zero network.
const noProviderDeps = {
  env: { GEN3D_DAILY_CAP: "10" },
  brainChat: brainOk,
  hfGenerate: async () => ({ ok: false, reason: "no_python_env" }),
  sleep: async () => {},
};

async function tinyGlb() {
  const doc = new Document();
  const buf = doc.createBuffer();
  const pos = doc.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1])).setBuffer(buf);
  const idx = doc.createAccessor().setType("SCALAR").setArray(new Uint32Array([0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3])).setBuffer(buf);
  const prim = doc.createPrimitive().setAttribute("POSITION", pos).setIndices(idx);
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
  return Buffer.from(await new NodeIO().writeBinary(doc));
}

function meshyOkDeps(glb, calls = []) {
  return {
    db: new Database(":memory:"),
    env: { MESHY_API_KEY: "test-key", GEN3D_DAILY_CAP: "10" },
    brainChat: brainOk,
    sleep: async () => {},
    fetchImpl: async (url) => {
      const u = String(url);
      calls.push(u);
      if (u.endsWith("/openapi/v2/text-to-3d")) {
        return { ok: true, status: 202, headers: { get: () => null }, json: async () => ({ id: "t1" }) };
      }
      if (u.includes("/openapi/v2/tasks/")) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ status: "SUCCEEDED", output: { model_urls: { glb: "https://cdn.example.test/m.glb" } } }) };
      }
      return {
        ok: true, status: 200, headers: { get: (n) => (n === "content-length" ? String(glb.length) : null) }, json: async () => ({}),
        arrayBuffer: async () => glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength),
      };
    },
  };
}

describe("generate_3d failure falls back to a layout", () => {
  const savedBudget = process.env.CONCORD_CHAT_JSON_BUDGET_MS;
  after(() => {
    if (savedBudget === undefined) delete process.env.CONCORD_CHAT_JSON_BUDGET_MS;
    else process.env.CONCORD_CHAT_JSON_BUDGET_MS = savedBudget;
  });

  it("an engineered ask with generation unavailable returns a biped layout without naming tools", async () => {
    const t0 = Date.now();
    const r = await executeToolCall(
      {
        userPrompt: IRON_MAN, chatTransport: "json", chatGenTimeoutMs: 30_000,
        chatGenDeadlineMs: Date.now() + 30_000, actor: { userId: "u1" }, gen3dDeps: noProviderDeps,
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: "iron man robot" } },
    );
    assert.ok(Date.now() - t0 < 5_000);
    assert.equal(r.ok, true);
    assert.equal(r.fellBackFrom, "generate_3d");
    assert.equal(r.artifact.kind, "mesh");
    assert.equal(r.result.spec.base, "legs");
    assert.equal(r.result.spec.wheels, 0);
    assert.ok(r.artifact.positions.length > 100);
    const reply = userFacingMeshReply(r);
    assert.match(reply, /robot layout is shown below/);
    assert.match(reply, /approximation/);
    assert.doesNotMatch(reply, /\bgenerate_3d\b|\bconkay_design\b|\bgenerate_image\b/);
    assert.equal(userFacingMeshReply({ artifact: { kind: "mesh", meshKind: "i-beam" }, result: { part: "beam" } }), "The 3D model is shown below.");
  });

  it("a free-form ask does not fall back to a robot, and the failure names no tool", async () => {
    const r = await executeToolCall(
      {
        userPrompt: "generate a 3d model of a dragon", chatTransport: "sse",
        chatGenDeadlineMs: Date.now() + 120_000, actor: { userId: "u1" }, gen3dDeps: noProviderDeps,
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: "a small dragon figurine" } },
    );
    assert.equal(r.ok, false);
    assert.equal(fallbackDesignCall("generate a 3d model of a dragon", "a dragon", r), null);
    const reply = composeToolTurnReply([r]);
    assert.match(reply, /unavailable|not configured/i);
    assert.doesNotMatch(reply, /\bgenerate_3d\b|\bconkay_design\b|\bgenerate_image\b/);
  });

  it("scrubs a failure that tells the user to use conkay_design", () => {
    const reply = composeToolTurnReply([{
      tool: "generate_3d",
      ok: false,
      error: "use conkay_design with a detailed spec",
    }]);
    assert.match(reply, /describe the part in more detail/);
    assert.match(reply, /Agent mode/);
    assert.doesNotMatch(reply, /\bconkay_design\b|\bgenerate_3d\b|\bgenerate_image\b|\brun_lens_action\b/);
    const echoed = scrubUserFacingToolNames("That failed. Try conkay_design with a detailed spec, or call generate_3d.");
    assert.doesNotMatch(echoed, /\bconkay_design\b|\bgenerate_3d\b/);
    assert.match(echoed, /describe the part in more detail/);
  });

  it("a non-streaming turn stays under the 90s budget and starts no generation", { timeout: 20_000 }, async () => {
    assert.ok(JSON_TURN_BUDGET_MS <= 90_000);
    assert.ok(JSON_TURN_BUDGET_MS >= 60_000);
    const open = chatGenerationBudget({ transport: "json", startedAt: Date.now() });
    assert.equal(open.capMs, JSON_TURN_BUDGET_MS);
    assert.ok(open.timeoutMs < 90_000);
    assert.equal(chatGenerationBudget({ transport: "sse", startedAt: Date.now() }).capMs, 120_000);
    const late = chatGenerationBudget({ transport: "json", startedAt: Date.now() - 80_000 });
    assert.ok(late.timeoutMs < 10_000);

    process.env.CONCORD_CHAT_JSON_BUDGET_MS = "6000";
    const startedAt = Date.now();
    const budget = chatGenerationBudget({ transport: "json", startedAt });
    assert.equal(budget.capMs, 6000);
    let providerHits = 0;
    const r = await executeToolCall(
      {
        userPrompt: IRON_MAN, chatTransport: "json",
        chatGenDeadlineMs: budget.deadlineMs, chatGenTimeoutMs: budget.timeoutMs,
        actor: { userId: "u1" },
        gen3dDeps: { ...noProviderDeps, fetchImpl: async () => { providerHits += 1; throw new Error("must not run"); } },
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: "iron man cad robot" } },
    );
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < budget.capMs + 3_000, `wall ${elapsed}ms exceeded the json budget`);
    assert.equal(r.ok, true);
    assert.equal(r.artifact.kind, "mesh");
    assert.equal(r.result.spec.base, "legs");
    assert.equal(providerHits, 0, "6s leaves nothing after the layout reserve, so generation is not started");
    assert.doesNotMatch(userFacingMeshReply(r), /\bconkay_design\b|\bgenerate_3d\b/);
  });

  it("an explicit realistic look does not start generation inside a short chat budget", async () => {
    let providerHits = 0;
    const ask = "Yes generate a 3d cad of an iron man like robot with a realistic look";
    const r = await executeToolCall(
      {
        userPrompt: ask, chatTransport: "json", chatGenTimeoutMs: 80_000,
        chatGenDeadlineMs: Date.now() + 85_000, actor: { userId: "u1" },
        gen3dDeps: { ...noProviderDeps, fetchImpl: async () => { providerHits += 1; throw new Error("must not run"); } },
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: ask } },
    );
    assert.equal(providerHits, 0);
    assert.equal(r.ok, true);
    assert.equal(r.layoutFirst, true);
    assert.equal(r.fallbackReason, "mesh_budget");
    assert.equal(r.result.spec.base, "legs");
  });

  it("an explicit realistic look generates only when the turn can finish it", async () => {
    const glb = await tinyGlb();
    for (const explicit of [false, true]) {
      const calls = [];
      const ask = explicit
        ? "Yes generate a 3d cad of an iron man like robot with a realistic look"
        : IRON_MAN;
      const r = await executeToolCall(
        {
          userPrompt: ask, chatGenDeadlineMs: Date.now() + 250_000,
          chatGenTimeoutMs: 250_000, actor: { userId: "u1" },
          gen3dDeps: meshyOkDeps(glb, calls),
        },
        async () => ({}),
        new Map(),
        { tool: "generate_3d", params: { prompt: ask } },
      );
      assert.equal(r.ok, true, explicit ? "explicit" : "plain");
      assert.equal(calls.length > 0, explicit, explicit ? "explicit look starts generation" : "plain CAD does not");
      if (explicit) assert.equal(r.artifact.meshKind, "generated");
      else assert.equal(r.layoutFirst, true);
    }
  });

  it("a short deadline never starts generation", async () => {
    let hits = 0;
    const r = await generate3dFromPrompt("a small dragon", {
      deadlineMs: Date.now() + 30_000, transport: "sse",
      fetchImpl: async () => { hits += 1; throw new Error("must not run"); },
      brainChat: brainOk, env: { MESHY_API_KEY: "test-key" },
    });
    assert.equal(r.ok, false);
    assert.equal(r.skippedMesh, true);
    assert.equal(r.reason, "mesh_budget");
    assert.doesNotMatch(r.error, /busy/i);
    assert.doesNotMatch(plain3dFailureReply(r, { transport: "sse" }), /busy/i);
    assert.equal(hits, 0);
  });
});

const TOOL_LEAK_RE = /\b(?:generate_3d|generate_image|conkay_design|conkay_solve|run_lens_action|run_compute|TOOL_CALL|TOOL_RESULT)\b|FLAT 2D|say exactly|DALL-E/i;
const PARROT = "GPU image generation is offline. It makes FLAT 2D pictures only — never use it for a 3D model, CAD model, STL or printable part.";

describe("organic 3D asks do not become a bookshelf", () => {
  it("seeds a robot layout from the user's words and refuses a creature", () => {
    const failed = { ok: false, reason: "provider_unavailable", error: "unavailable" };
    assert.equal(fallbackDesignCall("generate a 3d model of a dragon", "a bookshelf", failed), null);
    assert.equal(fallbackDesignCall("sculpt a statue of a horse", "a bookshelf", failed), null);
    assert.equal(fallbackDesignCall("a 3d model of a fern plant", "phone stand", failed), null);
    const robot = fallbackDesignCall("generate a 3d model of a robot", "a bookshelf", failed);
    assert.equal(robot.tool, "conkay_design");
    assert.match(robot.params.text, /robot/i);
    assert.doesNotMatch(robot.params.text, /bookshelf|shelf/i);
    assert.equal(isRecoverableToolFailure({ ok: false, terminal: true, retryHint: "call conkay_design", error: "3D generation is unavailable right now." }), false);
  });

  it("a creature ask with generate_3d failing does not substitute conkay", async () => {
    const r = await executeToolCall(
      {
        userPrompt: "generate a 3d model of a dragon", chatTransport: "sse",
        chatGenDeadlineMs: Date.now() + 120_000, actor: { userId: "u1" }, gen3dDeps: noProviderDeps,
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: "a bookshelf" } },
    );
    assert.equal(r.ok, false);
    assert.equal(r.fellBackFrom, undefined);
    assert.equal(r.artifact, undefined);
    assert.equal(r.terminal, true);
    assert.match(r.error, /unavailable|not configured/i);
    assert.doesNotMatch(r.error, /shelf|bookshelf|FLAT 2D/i);
    const reply = composeToolTurnReply([r]);
    assert.doesNotMatch(reply, TOOL_LEAK_RE);
    assert.doesNotMatch(reply, /shelf|bookshelf/i);
  });

  it("conkay_design will not return a bookshelf for a dragon", async () => {
    const r = await executeToolCall(
      { userPrompt: "generate a 3d model of a dragon" },
      async () => ({}),
      new Map(),
      { tool: "conkay_design", params: { text: "a bookshelf" } },
    );
    assert.equal(r.ok, false);
    assert.equal(r.terminal, true);
    assert.equal(r.artifact, undefined);
    assert.match(r.error, /3D generation is (?:busy|unavailable)/);
    assert.doesNotMatch(JSON.stringify(r.result || {}), /shelf/i);
    const reply = composeToolTurnReply([r]);
    assert.doesNotMatch(reply, TOOL_LEAK_RE);
    assert.doesNotMatch(reply, /shelf|bookshelf/i);
  });
});

describe("tool-description text never reaches the user", () => {
  it("strips the image-tool sentence and tool names, and keeps a real image failure", () => {
    const dragon = "generate a 3d model of a dragon";
    const cleaned = sanitizeUserReply(PARROT, { prompt: dragon });
    assert.match(cleaned, /3D generation is (?:busy|unavailable)/);
    assert.doesNotMatch(cleaned, TOOL_LEAK_RE);
    assert.doesNotMatch(cleaned, /GPU image generation is offline/);
    assert.equal(sanitizeUserReply("GPU image generation is offline", { prompt: "draw a red bike" }), "GPU image generation is offline");
    const named = sanitizeUserReply("Try generate_3d, then conkay_design, or generate_image.", { prompt: dragon });
    assert.doesNotMatch(named, TOOL_LEAK_RE);
    const shown = visibleChatReply(PARROT, dragon);
    assert.match(shown, /3D generation is (?:busy|unavailable)/);
    assert.doesNotMatch(shown, TOOL_LEAK_RE);
    assert.equal(visibleChatReply("Plain answer.", "q"), "Plain answer.");
  });
});

describe("chat stream keep-alives", () => {
  it("startSSE is called before the chat.respond await on /api/chat/stream", () => {
    const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../routes/chat.js"), "utf8");
    const start = src.indexOf('app.post("/api/chat/stream"');
    const end = src.indexOf("app.get(\"/api/chicken3/status\"", start);
    const body = src.slice(start, end);
    const sseAt = body.indexOf("startSSE(res)");
    const respondAt = body.indexOf('runMacro("chat","respond"', sseAt);
    assert.ok(sseAt >= 0 && respondAt > sseAt);
    const sse = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../lib/sse.js"), "utf8");
    assert.match(sse, /SSE_HEARTBEAT_MS = Number\(process\.env\.CONCORD_SSE_HEARTBEAT_MS\) \|\| 15000/);
  });
});

describe("generation failure stores no fake artifact", () => {
  it("no provider configured fails fast with an honest sentence and no artifact", async () => {
    const t0 = Date.now();
    const state = { dtus: new Map() };
    const r = await executeToolCall(
      { mediaState: state, actor: { userId: "u1" }, gen3dDeps: noProviderDeps },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: "generate a 3d model of a dragon statue" } },
    );
    assert.ok(Date.now() - t0 < 5_000);
    assert.equal(r.ok, false);
    assert.match(r.error, /unavailable|not configured/i);
    assert.equal(r.artifact, undefined);
    assert.equal(r.artifacts, undefined);
    assert.equal(state.dtus.size, 0);
  });

  it("a provider returning non-mesh bytes is not saved as a mesh", async () => {
    const state = { dtus: new Map() };
    const deps = meshyOkDeps(Buffer.from(GPU_BUSY_REPLY));
    const r = await executeToolCall(
      {
        userPrompt: "generate a 3d model of a dragon statue", mediaState: state,
        actor: { userId: "u1" }, gen3dDeps: { ...deps, hfGenerate: async () => ({ ok: false, reason: "no_python_env" }) },
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: "a dragon statue" } },
    );
    assert.equal(r.ok, false);
    assert.equal(r.artifact, undefined);
    assert.equal(r.artifacts, undefined);
    assert.equal(state.dtus.size, 0);
  });
});

describe("remote generation fits a stream turn", () => {
  it("a stream dragon turn requests and returns that mesh", { timeout: 30_000 }, async () => {
    const glb = await tinyGlb();
    const calls = [];
    const ask = "generate a 3d model of a dragon statue";
    const deps = meshyOkDeps(glb, calls);
    const r = await executeToolCall(
      {
        userPrompt: ask, chatTransport: "sse",
        chatGenDeadlineMs: Date.now() + 120_000, chatGenTimeoutMs: 120_000,
        actor: { userId: "u1" }, mediaState: { dtus: new Map() }, db: deps.db,
        gen3dDeps: deps,
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: ask } },
    );
    assert.equal(r.ok, true, r.error);
    assert.equal(r.artifact?.kind, "mesh");
    assert.ok(r.artifact.triangleCount >= 4);
    assert.equal(r.artifact.licenseClass, "owned");
    assert.ok(r.artifact.glb_b64, "the real GLB rides along for saving");
    assert.doesNotMatch(String(r.error || ""), /busy/i);
  });

  it("a JSON turn without room names streaming chat, not busy", async () => {
    let hits = 0;
    const ask = "generate a 3d model of a dragon statue";
    const r = await executeToolCall(
      {
        userPrompt: ask, chatTransport: "json", chatGenTimeoutMs: 80_000,
        chatGenDeadlineMs: Date.now() + 85_000, actor: { userId: "u1" },
        gen3dDeps: { ...noProviderDeps, fetchImpl: async () => { hits += 1; throw new Error("must not run"); } },
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: ask } },
    );
    assert.equal(hits, 0);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "mesh_budget");
    assert.match(r.error, /streaming chat/i);
    assert.doesNotMatch(r.error, /busy/i);
    const reply = composeToolTurnReply([r]);
    assert.match(reply, /streaming chat/i);
    assert.doesNotMatch(reply, /busy/i);
  });
});

describe("gen3dDeps cannot override identity or db", () => {
  it("ctx actor/db win over gen3dDeps userId/db", async () => {
    const glb = await tinyGlb();
    const realDb = new Database(":memory:");
    const deps = meshyOkDeps(glb, []);
    const fakeDb = deps.db;
    const r = await executeToolCall(
      {
        userPrompt: "generate a 3d model of a dragon statue", chatTransport: "sse",
        chatGenDeadlineMs: Date.now() + 120_000, chatGenTimeoutMs: 120_000,
        actor: { userId: "u-real" }, mediaState: { dtus: new Map() }, db: realDb,
        gen3dDeps: { ...deps, userId: "u-victim", db: fakeDb },
      },
      async () => ({}),
      new Map(),
      { tool: "generate_3d", params: { prompt: "a dragon statue" } },
    );
    assert.equal(r.ok, true, r.error);
    assert.equal(r.artifact.licenseClass, "owned");
    const day = new Date().toISOString().slice(0, 10);
    const realUsage = realDb.prepare(
      "SELECT user_id, count FROM gen3d_usage WHERE scope = 'user_day' AND period = ?").all(day);
    assert.deepEqual(realUsage, [{ user_id: "u-real", count: 1 }],
      "daily cap charged to the ctx actor in the ctx db");
    const fakeTables = fakeDb.prepare(
      "SELECT name FROM sqlite_master WHERE name IN ('gen3d_usage', 'gen3d_generations')").all();
    assert.deepEqual(fakeTables, [], "gen3dDeps db was never written");
    const prov = realDb.prepare("SELECT user_id, license_class FROM gen3d_generations").all();
    assert.deepEqual(prov, [{ user_id: "u-real", license_class: "owned" }]);
  });
});
