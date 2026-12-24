// server/lib/runtime/worker-adapters.js
//
// Worker adapters — groq / mistral / gemini / cerebras / local only (no missing keys).

import { providerChat } from "../byo-providers.js";
import { ollamaChat } from "../inference/ollama-client.js";
import { TASK_PROMPTS } from "../prompt-registry.js";

const DEFAULT_ALLOW = [
  "wr-groq", "wr-mistral", "wr-cerebras", "wr-gemini",
  "oc-", "ollama", "local",
];

function allowlist() {
  const raw = process.env.CONCORD_DILA_WORKER_ALLOWLIST;
  if (raw) return raw.split(",").map((s) => s.trim()).filter(Boolean);
  return DEFAULT_ALLOW;
}

export function isWorkerAllowed(workerId) {
  const w = String(workerId || "").toLowerCase();
  if (!w) return false;
  if (w.startsWith("cc-")) return false;
  if (w.startsWith("wr-grok")) return false;
  return allowlist().some((prefix) => w.startsWith(prefix.toLowerCase()) || w === prefix.toLowerCase());
}

function providerForWorker(workerId) {
  const w = String(workerId || "").toLowerCase();
  if (w.includes("groq")) return { provider: "groq", envKey: process.env.GROQ_API_KEY || process.env.CONCORD_PLATFORM_GROQ_API_KEY };
  if (w.includes("mistral")) return { provider: "mistral", envKey: process.env.MISTRAL_API_KEY || process.env.CONCORD_PLATFORM_MISTRAL_API_KEY };
  if (w.includes("gemini")) return { provider: "google", envKey: process.env.GEMINI_API_KEY || process.env.CONCORD_PLATFORM_GOOGLE_API_KEY };
  if (w.includes("cerebras")) return { provider: "cerebras", envKey: process.env.CEREBRAS_API_KEY };
  if (w.startsWith("oc-") || w.includes("local") || w.includes("ollama")) return { provider: "ollama", local: true };
  return null;
}

/**
 * Execute a coding/reasoning task on an allowed worker and return structured output.
 */
export async function executeWorkerTask({
  workerId, task, content, taskClass = "coding", compiledPrompt, maxResponseTokens, review = false, localChat = ollamaChat,
} = {}) {
  if (!isWorkerAllowed(workerId)) {
    return { ok: false, reason: "worker_not_allowed", workerId };
  }

  const route = providerForWorker(workerId);
  if (!route) {
    return { ok: false, reason: "no_adapter", workerId };
  }

  if (review && !route.local) return { ok: false, reason: "review_requires_local_worker", workerId };
  if (route.local) {
    const slot = taskClass === "coding" ? "utility" : "conscious";
    const messages = [
      { role: "system", content: compiledPrompt || TASK_PROMPTS.missionWorker() },
      { role: "user", content: JSON.stringify({ task, content }) },
    ];
    const response = await localChat(slot, messages, { maxTokens: maxResponseTokens || 1024, temperature: 0 });
    if (!response?.ok || !response.text?.trim()) return { ok: false, workerId, reason: response?.error || "empty_worker_response" };
    const out = { workerId, provider: "ollama", text: response.text, tokensIn: response.tokensIn, tokensOut: response.tokensOut };
    if (!review) return { ...out, ok: true };
    const reviewer = slot === "utility" ? "conscious" : "utility";
    const checked = await localChat(reviewer, [
      { role: "system", content: TASK_PROMPTS.missionReview() },
      { role: "user", content: JSON.stringify({ task, content, answer: response.text }) },
    ], { maxTokens: 256, temperature: 0 });
    if (!checked?.ok) return { ...out, ok: false, reason: "review_unavailable" };
    let verdict;
    try { verdict = JSON.parse(checked.text); } catch { return { ...out, ok: false, reason: "invalid_review" }; }
    if (typeof verdict?.pass !== "boolean" || typeof verdict.reason !== "string" || !verdict.reason.trim()) {
      return { ...out, ok: false, reason: "invalid_review" };
    }
    return { ...out, ok: verdict.pass, review: { reviewer, pass: verdict.pass, reason: verdict.reason.slice(0, 600) },
      tokensIn: (out.tokensIn || 0) + (checked.tokensIn || 0), tokensOut: (out.tokensOut || 0) + (checked.tokensOut || 0) };
  }

  if (!route.envKey) {
    return { ok: false, reason: "provider_key_missing", provider: route.provider, workerId };
  }

  const systemContent = compiledPrompt || "You are a coding worker. Return concise patches or structured @ACTION deltas only.";
  const messages = [
    { role: "system", content: systemContent },
    { role: "user", content: `Task: ${task}\n\n${content}` },
  ];

  const started = Date.now();
  const chat = await providerChat({
    provider: route.provider,
    apiKey: route.envKey,
    slot: taskClass === "coding" ? "repair" : "utility",
    messages,
    opts: { maxTokens: maxResponseTokens || 1024 },
  });

  return {
    ok: chat.ok === true && Boolean(chat.text?.trim()),
    workerId,
    provider: route.provider,
    latencyMs: Date.now() - started,
    text: chat.text || "",
    tokensIn: chat.tokensIn,
    tokensOut: chat.tokensOut,
    error: chat.error,
    result: {
      observation: { task, workerId, provider: route.provider, text: (chat.text || "").slice(0, 4000) },
    },
  };
}

export function filterAllowedWorkers(roster = []) {
  return roster.filter((w) => isWorkerAllowed(w.name || w.worker_id || w));
}
