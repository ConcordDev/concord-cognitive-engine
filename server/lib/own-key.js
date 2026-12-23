// server/lib/own-key.js
//
// "Use my own key" is its own choice, open to every account and separate from
// High Power (which spends Concord's provider accounts and stays invite-only).
//
//   off        saved keys are not used (the default; saving a key alone never
//              starts spending someone's money)
//   stop       my key does the work; if it fails, stop and tell me
//   allowance  my key does the work; if it fails, use my free Concord allowance
//
// It applies at the checkpoint every model request passes through
// (lib/ollama-request-guard.js), so ConKay, photo reading and every other AI
// feature use the key too, not only chat.

export const OWN_KEY_MODES = ["off", "stop", "allowance"];

export function getOwnKeyMode(db, userId) {
  if (!db || !userId) return "off";
  try {
    const m = db.prepare("SELECT own_key_mode FROM users WHERE id = ?").get(userId)?.own_key_mode;
    return OWN_KEY_MODES.includes(m) ? m : "off";
  } catch {
    return "off"; // migration 544 not applied
  }
}

/** The provider of the key this person has switched on for a slot, or null. */
export function ownKeyProvider(db, userId, slot) {
  if (getOwnKeyMode(db, userId) === "off") return null;
  try {
    const p = db.prepare("SELECT provider FROM user_brain_overrides WHERE user_id = ? AND brain_slot = ? AND active = 1").get(userId, slot)?.provider;
    return p && p !== "concord_default" && p !== "ollama" ? p : null;
  } catch {
    return null;
  }
}

export function setOwnKeyMode(db, userId, mode) {
  if (!OWN_KEY_MODES.includes(mode)) return { ok: false, reason: "invalid_own_key_mode", allowed: OWN_KEY_MODES };
  const r = db.prepare("UPDATE users SET own_key_mode = ? WHERE id = ?").run(mode, userId);
  return r.changes ? { ok: true, mode } : { ok: false, reason: "no_actor" };
}

const TOOL_SCHEMA_PROVIDERS = new Set(["openai", "anthropic", "openrouter"]);

/** A model-server request body as brainChat arguments. */
export function chatFromModelRequest(body, provider) {
  const raw = Array.isArray(body.messages) ? body.messages : [
    ...(body.system ? [{ role: "system", content: body.system }] : []),
    { role: "user", content: String(body.prompt || ""), images: body.images },
  ];
  const messages = raw.map((m) => {
    // Tool turns are written out as text: the id bookkeeping differs per provider.
    if (m.role === "tool") return { role: "user", content: `Tool result${m.tool_name || m.name ? ` (${m.tool_name || m.name})` : ""}:\n${m.content}` };
    let text = String(m.content || "");
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) text = `${text}\n[called ${m.tool_calls.map((t) => `${t.function?.name}(${JSON.stringify(t.function?.arguments || {})})`).join(", ")}]`.trim();
    if (!m.images?.length) return { role: m.role, content: text };
    return { role: m.role, content: [{ type: "text", text }, ...m.images.map((b) => ({ type: "image_url", image_url: { url: String(b).startsWith("data:") ? b : `data:${sniffImage(b)};base64,${b}` } }))] };
  });
  if (body.format) {
    const schema = typeof body.format === "object" ? ` matching this schema: ${JSON.stringify(body.format)}` : "";
    messages.unshift({ role: "system", content: `Reply with one JSON value only${schema}. No other text and no code fence.` });
  }
  const opts = {};
  if (Number.isFinite(body.options?.temperature)) opts.temperature = body.options.temperature;
  if (body.options?.num_predict > 0) opts.maxTokens = body.options.num_predict;
  if (body.tools?.length && TOOL_SCHEMA_PROVIDERS.has(provider)) {
    opts.tools = provider === "anthropic"
      ? body.tools.map((t) => ({ name: t.function.name, description: t.function.description || "", input_schema: t.function.parameters || { type: "object", properties: {} } }))
      : body.tools;
  }
  return { messages, opts };
}

function sniffImage(b64) {
  const s = String(b64);
  return s.startsWith("iVBOR") ? "image/png" : s.startsWith("R0lG") ? "image/gif" : s.startsWith("UklGR") ? "image/webp" : "image/jpeg";
}

/** brainChat's answer in the shape the model server would have sent. */
export function modelResponseFrom(r, { generate, stream }) {
  if (!r.ok) {
    const message = r.limitNotice?.message || r.message || null;
    return new Response(JSON.stringify({ error: r.error, message }), { status: message ? 429 : 502, headers: { "content-type": "application/json" } });
  }
  let text = r.text || "";
  const fenced = text.match(/^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/);
  if (generate.json && fenced) text = fenced[1];
  const counts = { done: true, done_reason: r.doneReason || "stop", prompt_eval_count: r.tokensIn || 0, eval_count: r.tokensOut || 0 };
  const calls = (r.toolCalls || []).map((t) => ({ function: { name: t.name, arguments: t.args || {} } }));
  const answer = generate.on ? { response: text } : { message: { role: "assistant", content: text, ...(calls.length ? { tool_calls: calls } : {}) } };
  const out = JSON.stringify({ model: r.model, ...answer, ...counts });
  return new Response(stream ? `${out}\n` : out, { status: 200, headers: { "content-type": stream ? "application/x-ndjson" : "application/json" } });
}
