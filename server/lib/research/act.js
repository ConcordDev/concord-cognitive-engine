// server/lib/research/act.js
//
// Research actions that need a signed-in person. A handler returns its result,
// or a string saying in plain words why not.
export const actionsFor = (register, h) => (name, fn) => register("research", name, async (ctx, _a, params = {}) => {
  try {
    const s = h.state(); if (!s) return { ok: false, error: "STATE unavailable" };
    const me = h.actor(ctx); if (!me || me === "anon") return { ok: false, error: "Sign in first.", reason: "sign_in" };
    const r = await fn(s, me, params || {}, ctx);
    return typeof r === "string" ? { ok: false, error: r } : { ok: true, result: r };
  } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

/** One question to the model. The words it wrote, or null when it did not answer. */
export async function askModel(llm, { system, prompt, maxTokens, temperature = 0.2, timeoutMs = 90_000 }) {
  if (typeof llm?.chat !== "function") return null;
  try {
    const out = await llm.chat({ system, messages: [{ role: "user", content: prompt }], maxTokens, temperature, timeoutMs });
    return out?.ok !== false && typeof out?.content === "string" && out.content.trim() ? out.content.trim() : null;
  } catch { return null; }
}
/** The JSON object inside a model's answer, or null. */
export function jsonIn(text) {
  const m = /\{[\s\S]*\}/.exec(text || ""); if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
