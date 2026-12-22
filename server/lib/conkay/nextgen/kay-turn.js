// server/lib/conkay/nextgen/kay-turn.js
//
// Kay turn seam: (1) cheap-brain propose for the research runner —
// the utility brain slot reads evidence excerpts and PROPOSES
// {value, unit, locator}; literal refind + crosscheck + sanity in
// research/runner.js decide, so a hallucinated proposal earns
// nothing. (2) Per-turn ledger recording for the chat/build path —
// every Kay turn (deterministic, planner, edit) records prompt hash
// (never the prompt), brain slot, tool calls and receipt ids into
// the signed turn ledger (turn-ledger.js, migration 541).
//
// No live LLM in pins: chat is injected; tests use mock brains.
// Ledger failure never breaks a build — it is returned labelled
// ({recorded:false, error}) so the caller can surface it, because a
// build that silently skipped its ledger entry would be exactly the
// unverifiable "AI said PASS" this exists to prevent.

import { recordTurn } from "./turn-ledger.js";

export const KAY_TURN_VERSION = "1.0.0";
export const CHEAP_BRAIN_SLOT = "utility";
const MAX_DOCS = 8;
const MAX_EXCERPT_CHARS = 2000;
const MAX_PROPOSALS = 12;

/**
 * Cheap-brain chat through brain routing (utility slot: the small
 * fast model in brain-profiles.js). Bounded; failure is a value.
 * Returns async (messages) => { ok, text } | { ok:false, error }.
 */
export async function defaultCheapChat({ db = null, userId = null, timeoutMs = 30000 } = {}) {
  const { brainChat } = await import("../../byo-router.js");
  return async (messages) => {
    try {
      const r = await brainChat({
        db, userId, slot: CHEAP_BRAIN_SLOT, messages,
        opts: { temperature: 0, maxTokens: 600, timeoutMs },
      });
      return r?.ok ? { ok: true, text: r.text, model: r.model ?? null }
        : { ok: false, error: r?.error || "model unavailable" };
    } catch (e) { return { ok: false, error: e.message }; }
  };
}

function parseProposals(text) {
  if (typeof text !== "string") return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fenced?.[1], text].filter(Boolean);
  // Also try the first [...] span in prose.
  const span = text.match(/\[[\s\S]*\]/);
  if (span) candidates.push(span[0]);
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (Array.isArray(parsed)) return parsed;
      if (Array.isArray(parsed?.proposals)) return parsed.proposals;
    } catch { /* next candidate */ }
  }
  return null;
}

/**
 * Build the research runner's propose(docs) seam from a chat fn.
 * The model only proposes; every proposal is shape-validated here
 * (finite value, unit string, locator naming a supplied doc) and
 * still has to survive literal refind downstream. A model failure
 * or unparseable reply proposes NOTHING (labelled on
 * propose.lastError) — never a guessed number.
 */
export function makeCheapPropose({ chat, subject = null, property = null, unit = null } = {}) {
  if (typeof chat !== "function") throw new TypeError("makeCheapPropose: chat(messages) fn required");
  const propose = async (docs) => {
    propose.lastError = null;
    const usable = (docs || []).filter((d) => d && typeof d.excerpt === "string" && d.locator)
      .slice(0, MAX_DOCS);
    if (!usable.length) { propose.lastError = "no_evidence_docs"; return []; }
    const messages = [
      { role: "system", content:
        "You extract candidate values from evidence excerpts. Reply with ONLY a JSON array "
        + '[{"value": <number>, "unit": "<unit as printed>", "locator": "<locator of the excerpt>"}]. '
        + "Copy numbers exactly as printed; never compute, convert, or invent. "
        + "If no excerpt states the value, reply []." },
      { role: "user", content:
        `Subject: ${subject || "(unspecified)"}\nProperty: ${property || "(unspecified)"}`
        + `${unit ? `\nUnit wanted: ${unit} (propose only values printed in a stated unit)` : ""}\n\n`
        + usable.map((d, i) => `[${i + 1}] locator: ${d.locator}\n${d.excerpt.slice(0, MAX_EXCERPT_CHARS)}`).join("\n\n") },
    ];
    let r;
    try { r = await chat(messages); }
    catch (e) { propose.lastError = `chat_threw: ${e.message}`; return []; }
    if (!r?.ok) { propose.lastError = r?.error || "model unavailable"; return []; }
    const raw = parseProposals(r.text);
    if (!raw) { propose.lastError = "unparseable_reply"; return []; }
    const locators = new Set(usable.map((d) => d.locator));
    const out = [];
    for (const p of raw.slice(0, MAX_PROPOSALS)) {
      const value = typeof p?.value === "number" ? p.value : Number(p?.value);
      if (!Number.isFinite(value)) continue;
      if (typeof p?.unit !== "string" || !p.unit.trim()) continue;
      if (!locators.has(p?.locator)) continue; // locator must name supplied evidence
      out.push({ value, unit: p.unit.trim(), locator: p.locator });
    }
    if (raw.length && !out.length) propose.lastError = "all_proposals_invalid_shape";
    return out;
  };
  propose.lastError = null;
  propose.brainSlot = CHEAP_BRAIN_SLOT;
  return propose;
}

/**
 * Record one Kay turn in the signed ledger. Never throws: returns
 * { recorded: true, turn } or { recorded: false, error } labelled.
 * prompt is hashed by recordTurn and scrubbed from traces.
 */
export function recordKayTurn(db, {
  userId, designId = null, prompt, brain = null, model = null,
  toolCalls = [], plugTrace = [], evidenceSha = null, receiptIds = [],
} = {}) {
  if (!db) return { recorded: false, error: "no_database", label: "turn NOT recorded: no database" };
  if (!userId || userId === "anon") return { recorded: false, error: "no_user", label: "turn NOT recorded: anonymous" };
  try {
    const turn = recordTurn(db, {
      userId, designId, prompt, brain, model, toolCalls, plugTrace, evidenceSha, receiptIds,
    });
    return { recorded: true, turnId: turn.id, turn };
  } catch (e) {
    return { recorded: false, error: String(e?.message || e), label: `turn NOT recorded: ${e?.message || e}` };
  }
}

/** Receipt ids a build report carries (attested envelopes), if any. */
export function receiptIdsFromReport(report) {
  const ids = [];
  const walk = (v, depth) => {
    if (!v || typeof v !== "object" || depth > 4 || ids.length >= 50) return;
    if (typeof v.signature?.digest === "string") ids.push(v.signature.digest);
    for (const child of Object.values(v)) walk(child, depth + 1);
  };
  walk(report, 0);
  return [...new Set(ids)];
}
