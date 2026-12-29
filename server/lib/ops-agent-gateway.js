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
  const baseUrl = String(env[`${prefix}_BASE_URL`] || "").trim() || null;
  if (!provider || (!apiKey && !baseUrl)) return null;
  const modelId = String(env[`${prefix}_MODEL`] || "").trim() || null;
  const timeoutMs = Number(env[`${prefix}_TIMEOUT_MS`]);
  return {
    provider,
    apiKey,
    baseUrl,
    modelId,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(Math.floor(timeoutMs), 20000) : 12000,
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
  // Relevance-select knowledge under the prompt cap: entries sharing
  // question tokens first, so a long first entry cannot hide the
  // answer stored later.
  const STOP = new Set(["what","when","where","which","your","you","the","and","for","are","does","do","is","it","to","of","a","an","in","on","at","me","my","we","our","can","could","please","tell","about","with","from","have","has"]);
  const stem = (t) => t.replace(/(ing|ed|es|s)$/, "");
  const qTokens = new Set(String(question || "").toLowerCase().split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t)).map(stem));
  const ranked = (knowledge || []).map((entry, index) => {
    const text = String(entry || "");
    const words = new Set(text.toLowerCase().split(/[^a-z0-9]+/).map((t) => t.replace(/(ing|ed|es|s)$/, "")));
    const score = [...qTokens].filter((t) => words.has(t)).length;
    return { text, index, score };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  let remaining = MAX_KNOWLEDGE_CHARS;
  const pieces = [];
  for (const { text: entry } of ranked) {
    if (remaining <= 0) break;
    const text = entry.slice(0, remaining);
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
  const answerer = async function opsAgentAnswerer({ business, question, knowledge } = {}) {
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
          baseUrl: slot.baseUrl,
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
  answerer.configured = slots.length > 0;
  return answerer;
}
