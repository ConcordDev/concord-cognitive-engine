// server/lib/ops-agent-gateway.js
//
// Hosted answerer for operator-provisioned business agents. The
// primary/fallback provider, model, and key for each slot come only
// from server environment (OPS_AGENT_PRIMARY_* / OPS_AGENT_FALLBACK_*);
// nothing provider-specific is hard-coded here. Calls reuse the shared
// providerChat adapter (including its outbound leak guard). When no
// slot is configured, or both fail, this returns null and the caller
// falls back to its deterministic extractive answer / escalation.

import { providerChat } from "./byo-providers.js";
import { TASK_PROMPTS } from "./prompt-registry.js";

const MAX_KNOWLEDGE_CHARS = 12000;
const MAX_ANSWER_CHARS = 4000;

function slotConfig(env, prefix) {
  const provider = String(env[`${prefix}_PROVIDER`] || "").trim();
  const apiKey = String(env[`${prefix}_API_KEY`] || "").trim();
  if (!provider || !apiKey) return null;
  const modelId = String(env[`${prefix}_MODEL`] || "").trim() || null;
  const timeoutMs = Number(env[`${prefix}_TIMEOUT_MS`]);
  return {
    provider,
    apiKey,
    modelId,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(Math.floor(timeoutMs), 60000) : 20000,
  };
}

function buildMessages({ business, question, knowledge }) {
  const profile = [
    `Business: ${business?.name || "the business"} (${business?.type || "business"})`,
    business?.config?.branded_name ? `Agent name: ${business.config.branded_name}` : "",
    business?.config?.tone ? `Tone: ${business.config.tone}` : "",
    business?.hours?.summary ? `Hours: ${business.hours.summary}` : "",
    ...Object.entries(business?.hours || {})
      .filter(([day]) => day !== "summary")
      .map(([day, hours]) => `${day} hours: ${hours}`),
  ].filter(Boolean).join("\n");
  let remaining = MAX_KNOWLEDGE_CHARS;
  const pieces = [];
  for (const entry of knowledge || []) {
    if (remaining <= 0) break;
    const text = String(entry || "").slice(0, remaining);
    if (text) pieces.push(text);
    remaining -= text.length;
  }
  const system = TASK_PROMPTS.opsBusinessAgent({ profile, knowledge: pieces.join("\n\n") });
  return [
    { role: "system", content: system },
    { role: "user", content: String(question || "").slice(0, 1000) },
  ];
}

/**
 * Create the answerer injected as opsDeps.answerer. `chat` is
 * injectable for tests; production uses providerChat.
 */
export function createOpsAgentAnswerer({ env = process.env, chat = providerChat } = {}) {
  const slots = [
    slotConfig(env, "OPS_AGENT_PRIMARY"),
    slotConfig(env, "OPS_AGENT_FALLBACK"),
  ].filter(Boolean);
  return async function opsAgentAnswerer({ business, question, knowledge } = {}) {
    if (!slots.length || !question) return null;
    const messages = buildMessages({ business, question, knowledge });
    for (const slot of slots) {
      let result = null;
      try {
        result = await chat({
          provider: slot.provider,
          apiKey: slot.apiKey,
          slot: "utility",
          modelId: slot.modelId,
          messages,
          opts: { temperature: 0.2, maxTokens: 500, timeoutMs: slot.timeoutMs },
        });
      } catch {
        result = null;
      }
      if (!result?.ok) continue;
      const answer = String(result.text || "").trim().slice(0, MAX_ANSWER_CHARS);
      if (!answer) continue;
      // A grounded "I don't know" is terminal: do not spend a second
      // call asking the fallback to guess from the same knowledge.
      if (/^ESCALATE\b/i.test(answer)) return null;
      return { answer };
    }
    return null;
  };
}
