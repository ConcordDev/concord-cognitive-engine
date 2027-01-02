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
import { MAX_RESULT_BYTES, numbersIn, unsupportedNumbers } from "./ops-agent-tools.js";

const MAX_KNOWLEDGE_CHARS = 12000;
const MAX_ANSWER_CHARS = 4000;
const MAX_ANSWER_TOKENS = 500;
// With tools, one answer is at most this many provider calls per slot.
const MAX_ROUNDS = 4;
const MAX_TOOL_CALLS_PER_ROUND = 3;
const MAX_ANSWER_MS = 40_000; // all rounds and slots together
// Adapters that send tool definitions and keep the tool-call links.
const TOOL_PROVIDERS = new Set(["openai", "openrouter", "custom_openai", "deepseek"]);
// Used when a slot has no price set: deliberately high, so an unpriced model
// is over-counted rather than free.
const UNPRICED_USD_PER_M = { in: 10, out: 50 };

// Dollars per million tokens equals micro-dollars per token.
function rate(raw, fallback) {
  const n = raw === undefined || String(raw).trim() === "" ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function hostOnly(raw) {
  const host = String(raw || "").trim();
  return host ? { order: [host], allow_fallbacks: false } : {};
}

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
    // On a routing service: one fixed host, and only hosts that keep nothing.
    routing: provider === "openrouter" ? { data_collection: "deny", zdr: true, ...hostOnly(env[`${prefix}_HOST`]) } : null,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(Math.floor(timeoutMs), 20000) : 12000,
    usdInPerM: rate(env[`${prefix}_USD_IN_PER_M`], UNPRICED_USD_PER_M.in),
    usdOutPerM: rate(env[`${prefix}_USD_OUT_PER_M`], UNPRICED_USD_PER_M.out),
  };
}

const MAX_HISTORY_CHARS = 4000;
/** The conversation so far, newest kept first when it is long, as alternating turns starting with the customer. */
function pastTurns(history) {
  const turns = [];
  let room = MAX_HISTORY_CHARS;
  for (const m of [...(history || [])].reverse()) {
    const text = String(m.body || "").slice(0, 800);
    room -= text.length;
    if (room < 0) break;
    const role = m.role === "customer" ? "user" : "assistant";
    const content = m.role === "owner" ? `[from the owner] ${text}` : text;
    if (turns[0]?.role === role) turns[0].content = `${content}\n${turns[0].content}`;
    else turns.unshift({ role, content });
  }
  if (turns[0]?.role === "assistant") turns.shift();
  return turns;
}

function buildMessages({ business, question, knowledge, history = [], clock = null, tools = false, work = null }) {
  const past = pastTurns(history);
  const profile = [
    `Business: ${business?.name || "the business"} (${business?.type || "business"})`,
    business?.config?.branded_name ? `Agent name: ${business.config.branded_name}` : "",
    business?.config?.tone ? `Tone: ${business.config.tone}` : "",
    business?.hours?.summary ? `Hours: ${business.hours.summary}` : "",
    ...Object.entries(business?.hours || {})
      .filter(([day]) => day !== "summary")
      .map(([day, hours]) => `${day} hours: ${hours}`),
    business?.config?.booking_url ? `Booking page, where customers pick a time themselves: ${business.config.booking_url}` : "",
    clock?.changes?.length ? `Changes to the usual hours, which come before them: ${clock.changes.join(" ")}` : "",
    clock ? `Right now at the business it is ${clock.time} on ${clock.date}. ${clock.line}` : "Today's date and the time at the business aren't known.",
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
  const system = work ? TASK_PROMPTS.opsOwnerWork({ ...work, profile, knowledge: pieces.join("\n\n"), tools })
    : TASK_PROMPTS.opsBusinessAgent({ profile, knowledge: pieces.join("\n\n"), tools, conversation: past.length > 0 });
  const asked = String(question || "").slice(0, work ? 4000 : 1000);
  // Two messages in a row from the customer go as one turn.
  const earlier = past.at(-1)?.role === "user" ? `${past.pop().content}\n` : "";
  return [
    { role: "system", content: system },
    ...past,
    { role: "user", content: earlier + asked },
  ];
}

const toolBytes = (tools) => (tools ? Buffer.byteLength(JSON.stringify(tools.specs)) : 0);

/** Most one call can cost: one token per byte sent, full-length answer. */
function worstMicros(slot, messages, tools = null) {
  const bytes = messages.reduce((sum, m) => sum + Buffer.byteLength(m.content || "")
    + (m.tool_calls ? Buffer.byteLength(JSON.stringify(m.tool_calls)) : 0) + 64, toolBytes(tools));
  return bytes * slot.usdInPerM + MAX_ANSWER_TOKENS * slot.usdOutPerM;
}

/** Most a whole answer can cost: every round used, each carrying full-size tool results. */
function worstAnswerMicros(slot, messages, tools) {
  const first = worstMicros(slot, messages, tools);
  if (!tools) return first;
  const growth = MAX_ANSWER_TOKENS * 4 + MAX_TOOL_CALLS_PER_ROUND * (MAX_RESULT_BYTES + 256);
  const carried = (MAX_ROUNDS * (MAX_ROUNDS - 1)) / 2;
  return MAX_ROUNDS * first + carried * growth * slot.usdInPerM;
}

/** What a call cost. Unknown (timeout, no usage reported) counts as the most. */
function callMicros(slot, messages, result, tools) {
  if (result?.tokensIn > 0) return result.tokensIn * slot.usdInPerM + (result.tokensOut || 0) * slot.usdOutPerM;
  // The provider answered with an error status, or we never sent the request.
  if (result && !result.ok && /_[45]\d\d\b|missing_api_key|unknown_provider|no_default_model|blocked_secret|airgap/i.test(String(result.error))) return 0;
  return worstMicros(slot, messages, tools);
}

/** The first sentence the business's wording rules refuse, for the model to fix. */
function blockedSentence(answer, acceptable) {
  const bad = answer.split(/(?<=[.!?])\s+/).find((part) => !acceptable(part));
  return bad ? `: "${bad.slice(0, 300)}"` : "";
}

/**
 * Create the answerer injected as opsDeps.answerer. `chat` is injectable for
 * tests; production uses providerChat. `tools` (createOpsAgentTools) lets the
 * agent use Concord's public calculators and turns on the number check.
 */
export function createOpsAgentAnswerer({ env = process.env, chat = providerChat, tools = null, now = Date.now } = {}) {
  const slots = [
    slotConfig(env, "OPS_AGENT_PRIMARY"),
    slotConfig(env, "OPS_AGENT_FALLBACK"),
  ].filter(Boolean);
  const toolsFor = (slot) => (tools && TOOL_PROVIDERS.has(slot.provider) ? tools : null);

  /** One slot's attempt: { answer, handoff }, { escalate: true }, or null to try the next slot. */
  async function attempt(slot, { acceptable, ...input }, onCost, deadline) {
    const use = toolsFor(slot);
    const messages = buildMessages({ ...input, tools: !!use });
    const known = messages.flatMap((m) => numbersIn(m.content));
    const sentBack = new Set(); // each check sends an answer back at most once
    for (let round = 1; round <= (use ? MAX_ROUNDS : 1); round += 1) {
      const left = deadline - now();
      if (left < 1000) return null;
      let result = null;
      try {
        result = await chat({
          provider: slot.provider,
          apiKey: slot.apiKey,
          slot: "utility",
          modelId: slot.modelId,
          baseUrl: slot.baseUrl,
          messages,
          opts: {
            temperature: 0.2, maxTokens: MAX_ANSWER_TOKENS, timeoutMs: Math.min(slot.timeoutMs, left),
            ...(slot.routing ? { routing: slot.routing } : {}),
            // The last round must answer, not ask for another tool.
            ...(use ? { sendTools: true, tools: use.specs, toolChoice: round === MAX_ROUNDS ? "none" : "auto" } : {}),
          },
        });
      } catch {
        result = null;
      }
      // Paid for even when the answer is "I don't know" or unusable.
      onCost?.(callMicros(slot, messages, result, use));
      if (!result?.ok) return null;

      const calls = use && round < MAX_ROUNDS ? (result.toolCalls || []).slice(0, MAX_TOOL_CALLS_PER_ROUND) : [];
      if (calls.length) {
        messages.push({
          role: "assistant", content: "",
          tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })),
        });
        for (const c of calls) {
          const out = await use.run(c.name, c.args, known);
          if (out.ok) known.push(...numbersIn(out.text));
          messages.push({ role: "tool", tool_call_id: c.id, content: out.text });
        }
        continue;
      }

      const said = String(result.text || "").trim().slice(0, MAX_ANSWER_CHARS);
      if (!said) return null;
      // A last line of HANDOFF: the owner is needed for the rest of the message.
      const answer = said.replace(/\n+\W*HANDOFF\b.*$/s, "").trim();
      const handoff = answer !== said;
      if (/^\W*HANDOFF\b/.test(answer) || !answer) return { escalate: true };
      // A grounded "I don't know" is terminal: do not spend a second
      // call asking the fallback to guess from the same knowledge.
      if (/^ESCALATE\b/i.test(answer)) return { escalate: true };
      const strict = use || input.work; // the owner's own jobs are checked with or without calculators
      const wrong = strict ? unsupportedNumbers(answer, known) : [];
      const blocked = !wrong.length && strict && acceptable && !acceptable(answer);
      if (!wrong.length && !blocked) return { answer, handoff };
      const check = wrong.length ? "numbers" : "wording";
      if (sentBack.has(check)) return null;
      sentBack.add(check);
      messages.push({ role: "assistant", content: answer }, {
        role: "user",
        content: wrong.length
          ? `Automatic check: ${wrong.slice(0, 5).join(", ")} is not in the business facts, the customer's message, or a tool result. Work it out with a tool from supplied numbers, or reply with exactly: ESCALATE`
          : input.work ? `Automatic check: this has a phone number, email or link nobody gave${blockedSentence(answer, acceptable)}. Write it again without it.`
            : `Automatic check: this wording can't be sent${blockedSentence(answer, acceptable)}. Answer the customer again in short plain sentences that state facts ("The price is ..."). Don't offer to do anything, and don't word anything as already done, booked, applied or approved. Don't mention this check.`,
      });
    }
    return null;
  }

  const answerer = async function opsAgentAnswerer({ business, question, knowledge, history, clock, onCost, onEscalate, acceptable } = {}) {
    if (!slots.length || !question) return null;
    const deadline = now() + MAX_ANSWER_MS;
    for (const slot of slots) {
      const out = await attempt(slot, { business, question, knowledge, history, clock, acceptable }, onCost, deadline);
      if (out?.escalate) onEscalate?.();
      if (out) return out.answer ? { answer: out.answer, ...(out.handoff ? { handoff: true } : {}) } : null;
    }
    return null;
  };
  answerer.configured = slots.length > 0;

  /** One small job for the owner. { answer } when one passed the checks, {} when none did. */
  answerer.help = async ({ business, knowledge, clock, kind, asked, before, acceptable, onCost }) => {
    const deadline = now() + MAX_ANSWER_MS;
    for (const slot of slots) {
      const out = await attempt(slot, { business, question: asked, knowledge, clock, acceptable, work: { kind, before } }, onCost, deadline);
      if (out) return out.answer && !out.handoff ? { answer: out.answer } : {};
    }
    return {};
  };

  const asMessages = ({ system, text }) => [{ role: "system", content: system }, { role: "user", content: String(text || "").slice(0, 2000) }];
  /**
   * One short piece of writing for the owner, such as a draft reply. Numbers must come from what
   * they sent, and `check` can turn a draft down. Null when no slot gives one that passes.
   */
  answerer.write = async ({ system, text, check = () => true, onCost }) => {
    const messages = asMessages({ system, text });
    const known = messages.flatMap((m) => numbersIn(m.content));
    for (const slot of slots) {
      let result = null;
      try {
        result = await chat({
          provider: slot.provider, apiKey: slot.apiKey, slot: "utility", modelId: slot.modelId, baseUrl: slot.baseUrl, messages,
          opts: { temperature: 0.2, maxTokens: MAX_ANSWER_TOKENS, timeoutMs: slot.timeoutMs, ...(slot.routing ? { routing: slot.routing } : {}) },
        });
      } catch { result = null; }
      onCost?.(callMicros(slot, messages, result, null));
      const said = result?.ok ? String(result.text || "").trim().slice(0, MAX_ANSWER_CHARS) : "";
      if (said && !unsupportedNumbers(said, known).length && check(said)) return said;
    }
    return null;
  };
  answerer.writeWorstMicros = (input) => slots.reduce((sum, slot) => sum + worstMicros(slot, asMessages(input)), 0);
  answerer.worstCaseMicros = (input) => slots.reduce((sum, slot) => {
    const use = toolsFor(slot);
    return sum + worstAnswerMicros(slot, buildMessages({ ...input, tools: !!use }), use);
  }, 0);
  return answerer;
}
