// server/lib/llm-stream.js
//
// Streaming readers for model responses. A caller that wants the answer as it
// is written passes `opts.onDelta(text)`; the adapter then asks the provider to
// stream and reads the response with one of these. Each reader returns the
// SAME object the non-streaming response body would have parsed to, so the
// adapter's existing parsing, usage accounting and error handling run
// unchanged and the final result shape is identical either way.
//
// Only the text answer streams. A call with tools stays non-streaming (the
// adapters check wantsStream), and a provider without a reader here simply
// returns the whole answer at the end; callers must not assume any deltas.
//
// onDelta errors are swallowed: a broken listener must never fail the call.

/** True when the caller asked for deltas and the call has no tools. */
export function wantsStream(opts) {
  return typeof opts?.onDelta === "function" && !(opts.tools?.length);
}

function emit(onDelta, text) {
  if (!text) return;
  try { onDelta(text); } catch { /* a listener error never fails the call */ }
}

/** Yield each line of a fetch Response body (web ReadableStream of bytes). */
async function* lines(res) {
  if (!res.body) {
    // A body-less Response (some test doubles): fall back to the whole text.
    const all = await res.text();
    for (const l of all.split(/\r?\n/)) yield l;
    return;
  }
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      yield buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
    }
  }
  buf += decoder.decode();
  if (buf) yield buf.replace(/\r$/, "");
}

/** Server-sent events: yield each `data:` payload parsed as JSON. */
async function* sseData(res) {
  for await (const line of lines(res)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try { yield JSON.parse(data); } catch { /* skip a malformed event */ }
  }
}

/**
 * OpenAI-compatible chat-completions stream (OpenAI, xAI, Groq, Mistral,
 * OpenRouter). Request it with `stream: true, stream_options: { include_usage: true }`.
 * Returns `{ choices: [{ message: { content } }], usage }`, the non-streaming body's shape.
 */
export async function readOpenAiStream(res, onDelta, { promptChars = 0 } = {}) {
  let content = "";
  let usage = null;
  let finish = null;
  for await (const ev of sseData(res)) {
    if (ev?.error) throw new Error(String(ev.error?.message || ev.error?.type || "stream_error"));
    const ch = ev?.choices?.[0];
    const d = ch?.delta?.content;
    if (typeof d === "string" && d) { content += d; emit(onDelta, d); }
    if (ch?.finish_reason) finish = ch.finish_reason;
    if (ev?.usage) usage = ev.usage;
    else if (ev?.x_groq?.usage) usage = ev.x_groq.usage;
  }
  // A provider that sends no usage on a stream: estimate (~4 chars a token) so
  // spend metering and the user's own budget never see a free call.
  if (!usage) usage = { prompt_tokens: Math.ceil(promptChars / 4), completion_tokens: Math.ceil(content.length / 4), estimated: true };
  return { choices: [{ message: { content }, finish_reason: finish }], ...(usage ? { usage } : {}) };
}

/**
 * Anthropic Messages stream (`stream: true`). Returns
 * `{ content: [{ type: "text", text }], usage: { input_tokens, output_tokens } }`.
 */
export async function readAnthropicStream(res, onDelta) {
  let text = "";
  let inTok = 0;
  let outTok = 0;
  let stop = null;
  for await (const ev of sseData(res)) {
    if (ev?.type === "error") throw new Error(String(ev.error?.message || ev.error?.type || "stream_error"));
    if (ev?.type === "message_start") {
      inTok = ev.message?.usage?.input_tokens || 0;
      outTok = ev.message?.usage?.output_tokens || 0;
    } else if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta") {
      const d = ev.delta.text || "";
      text += d; emit(onDelta, d);
    } else if (ev?.type === "message_delta") {
      if (ev.usage?.output_tokens != null) outTok = ev.usage.output_tokens;
      if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
    }
  }
  return { content: [{ type: "text", text }], stop_reason: stop, usage: { input_tokens: inTok, output_tokens: outTok } };
}

/**
 * Ollama /api/chat stream (`stream: true`, newline-delimited JSON). Returns the
 * final non-streaming body's shape: `{ message: { content, thinking }, model,
 * prompt_eval_count, eval_count, done_reason }`. Thinking text is collected but
 * never emitted: only the answer streams.
 */
export async function readOllamaStream(res, onDelta) {
  let content = "";
  let thinking = "";
  let last = {};
  for await (const line of lines(res)) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev?.error) throw new Error(String(ev.error));
    const d = ev?.message?.content;
    if (typeof d === "string" && d) { content += d; emit(onDelta, d); }
    if (typeof ev?.message?.thinking === "string") thinking += ev.message.thinking;
    if (ev?.done) last = ev;
  }
  return {
    model: last.model,
    message: { role: "assistant", content, ...(thinking ? { thinking } : {}) },
    prompt_eval_count: last.prompt_eval_count || 0,
    eval_count: last.eval_count || 0,
    done_reason: last.done_reason || null,
  };
}
