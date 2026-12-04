// opts.onDelta streams the answer from the provider adapters (OpenAI and the
// OpenAI-compatible ones, Anthropic, Ollama) and the final result is the same
// shape as a non-streaming call, usage included.
//
// fetch is stubbed; each stub answers with a real ReadableStream cut into
// 7-byte chunks so events are split mid-line.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/llm-stream-adapters.test.js
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { providerChat } from "../lib/byo-providers.js";
import { ollamaChat } from "../lib/inference/ollama-client.js";

const REAL_FETCH = globalThis.fetch;
after(() => { globalThis.fetch = REAL_FETCH; });

function chunked(text, size = 7) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  });
}

let lastBody = null;
function stub(streamText, jsonBody) {
  globalThis.fetch = async (_url, init) => {
    lastBody = JSON.parse(init.body);
    if (lastBody.stream) return new Response(chunked(streamText), { status: 200 });
    return new Response(JSON.stringify(jsonBody), { status: 200 });
  };
}

const sse = (events) => events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
const msgs = [{ role: "system", content: "be brief" }, { role: "user", content: "say hello world" }];

describe("provider adapters stream through opts.onDelta", () => {
  it("OpenAI: deltas arrive in order, final text and usage match", async () => {
    stub(sse([
      { choices: [{ delta: { role: "assistant" } }] },
      { choices: [{ delta: { content: "Hello" } }] },
      { choices: [{ delta: { content: ", wor" } }] },
      { choices: [{ delta: { content: "ld" }, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 11, completion_tokens: 3 } },
      "[DONE]",
    ]));
    const deltas = [];
    const r = await providerChat({ provider: "openai", apiKey: "k", slot: "conscious", messages: msgs, opts: { onDelta: (d) => deltas.push(d) } });
    assert.equal(lastBody.stream, true);
    assert.deepEqual(lastBody.stream_options, { include_usage: true });
    assert.deepEqual(deltas, ["Hello", ", wor", "ld"]);
    assert.equal(r.ok, true);
    assert.equal(r.text, "Hello, world");
    assert.equal(r.tokensIn, 11);
    assert.equal(r.tokensOut, 3);
  });

  it("Anthropic: text deltas stream, usage comes from message_start and message_delta", async () => {
    stub([
      "event: message_start", `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 20, output_tokens: 1 } } })}`, "",
      `data: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })}`, "",
      `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi " } })}`, "",
      `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "there" } })}`, "",
      `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } })}`, "",
      `data: ${JSON.stringify({ type: "message_stop" })}`, "",
    ].join("\n"));
    const deltas = [];
    const r = await providerChat({ provider: "anthropic", apiKey: "k", slot: "conscious", messages: msgs, opts: { onDelta: (d) => deltas.push(d) } });
    assert.equal(lastBody.stream, true);
    assert.equal(lastBody.system, "be brief");
    assert.deepEqual(deltas, ["Hi ", "there"]);
    assert.deepEqual({ ok: r.ok, text: r.text, tokensIn: r.tokensIn, tokensOut: r.tokensOut }, { ok: true, text: "Hi there", tokensIn: 20, tokensOut: 7 });
  });

  it("Groq (OpenAI-compatible, no usage in the stream): tokens are estimated, never zero", async () => {
    stub(sse([{ choices: [{ delta: { content: "abcdefgh" } }] }, "[DONE]"]));
    const r = await providerChat({ provider: "groq", apiKey: "k", slot: "conscious", messages: msgs, opts: { onDelta: () => {} } });
    assert.equal(lastBody.stream, true);
    assert.equal(lastBody.stream_options, undefined, "not sent to a provider that may reject it");
    assert.equal(r.text, "abcdefgh");
    assert.equal(r.tokensOut, 2);
    assert.ok(r.tokensIn > 0);
  });

  it("Ollama: NDJSON stream; thinking is not emitted; model and counts are kept", async () => {
    const nd = [
      { model: "qwen:7b", message: { role: "assistant", content: "", thinking: "hmm" }, done: false },
      { model: "qwen:7b", message: { role: "assistant", content: "Yes" }, done: false },
      { model: "qwen:7b", message: { role: "assistant", content: ", done." }, done: false },
      { model: "qwen:7b", message: { role: "assistant", content: "" }, done: true, done_reason: "stop", prompt_eval_count: 9, eval_count: 4 },
    ].map((o) => JSON.stringify(o)).join("\n") + "\n";
    stub(nd);
    const deltas = [];
    const r = await ollamaChat("conscious", msgs, { onDelta: (d) => deltas.push(d) });
    assert.equal(lastBody.stream, true);
    assert.deepEqual(deltas, ["Yes", ", done."]);
    assert.deepEqual({ ok: r.ok, text: r.text, tokensIn: r.tokensIn, tokensOut: r.tokensOut, model: r.model, doneReason: r.doneReason },
      { ok: true, text: "Yes, done.", tokensIn: 9, tokensOut: 4, model: "qwen:7b", doneReason: "stop" });
  });

  it("no onDelta, or a call with tools: the request stays non-streaming", async () => {
    stub("", { choices: [{ message: { content: "plain" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    const r = await providerChat({ provider: "openai", apiKey: "k", slot: "conscious", messages: msgs });
    assert.equal(lastBody.stream, false);
    assert.equal(r.text, "plain");
    await providerChat({ provider: "openai", apiKey: "k", slot: "conscious", messages: msgs, opts: { onDelta: () => {}, tools: [{ type: "function", function: { name: "f", parameters: {} } }] } });
    assert.equal(lastBody.stream, false);
  });

  it("a listener that throws does not fail the call", async () => {
    stub(sse([{ choices: [{ delta: { content: "ok" } }] }, { choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }, "[DONE]"]));
    const r = await providerChat({ provider: "openai", apiKey: "k", slot: "conscious", messages: msgs, opts: { onDelta: () => { throw new Error("listener broke"); } } });
    assert.equal(r.ok, true);
    assert.equal(r.text, "ok");
  });

  it("a stream that reports an error mid-way is a failed call, not a partial success", async () => {
    stub(sse([{ choices: [{ delta: { content: "par" } }] }, { error: { message: "overloaded" } }]));
    const r = await providerChat({ provider: "openai", apiKey: "k", slot: "conscious", messages: msgs, opts: { onDelta: () => {} } });
    assert.equal(r.ok, false);
  });
});
