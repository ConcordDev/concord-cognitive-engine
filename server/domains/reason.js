// server/domains/reason.js
//
// Verification macros — the "is this actually true?" layer for ConKay and any
// lens. reason.verify judges a claim against its cited DTUs: a deterministic
// citation-resolution floor (catches fabricated citations with no brains) plus
// the multi-brain council as the semantic judge when the brains are up.

import { verifyClaim } from "../lib/reason-verify.js";
import { proveClaim, classifyAmenable } from "../lib/proof-gate.js";
import { deliberate } from "../lib/shadow-council.js";
import { evaluateAnswer } from "../lib/research/answer-eval.js";

export default function registerReasonMacros(register) {
  register("reason", "verify", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const citationIds = input.citations || input.citationIds || input.dtuIds || [];
    return verifyClaim(db, {
      claim: input.claim,
      citationIds: Array.isArray(citationIds)
        ? citationIds.map((c) => (typeof c === "object" && c ? c.id : c))
        : [],
      requesterId: ctx?.actor?.userId || null,
      // No real account = anonymous: deterministic verdict only, no
      // council/proof spend, nothing minted or saved.
      anonymous: !(ctx?.actor?.userId && ctx.actor.userId !== "anon" && ctx.actor.userId !== "anonymous"),
      useCouncil: input.useCouncil !== false,
      useProof: input.useProof !== false,
      // Honest ConKay HUD beats: emit a real `macro:stage` at each phase the
      // verification actually reaches (resolving_citations → judging → proving).
      onStage: typeof ctx?.emitMacroStage === "function" ? ctx.emitMacroStage : null,
    });
  }, {
    note: "verify a claim against its cited DTUs — deterministic citation floor + multi-brain council judge + (for math/logic claims) a sound Z3 proof gate",
    llmHint: true,
  });

  // Direct formal-proof check — answers "is this claim mathematically VALID?"
  // (orthogonal to citation grounding). The subconscious brain formalises the
  // claim into refutation-style SMT-LIB; Z3 rules proven/refuted/unknown. No-op
  // (verdict:"unavailable") when Z3 isn't installed — sound or silent, never faked.
  register("reason", "prove", async (ctx, input = {}) => {
    const db = ctx?.db;
    const claim = String(input.claim || "").trim();
    if (!claim) return { ok: false, reason: "no_claim" };
    if (!classifyAmenable(claim).amenable) {
      return { ok: true, verdict: "not_amenable", amenable: false, claim };
    }
    let brainFn = null;
    try {
      const { brainChat } = await import("../lib/byo-router.js");
      brainFn = async (messages) => {
        const r = await brainChat({ db, userId: ctx?.actor?.userId || null, slot: "subconscious", messages });
        return { text: r?.text || "" };
      };
    } catch { brainFn = null; }
    const result = await proveClaim({ claim, brainFn });
    return { ok: true, claim, ...result };
  }, {
    note: "formally check whether a math/logic claim is valid via the subconscious brain → SMT-LIB → Z3 (sound when Z3 is installed; degrades to verdict:'unavailable')",
    llmHint: true,
  });

  // Shadow Reasoning Council (#12) — runs the five-voice council on a question
  // and (when persist) mints a citable shadow_reasoning DTU that preserves the
  // DISSENT a flat vote throws away. Deterministic; no brains required.
  register("reason", "council", async (ctx, input = {}) => {
    const db = ctx?.db;
    return deliberate(db, {
      question: input.question || input.claim,
      proposal: input.proposal || null,
      qualiaState: input.qualiaState || null,
      requesterId: ctx?.actor?.userId || input.userId || null,
      persist: input.persist === true,
    });
  }, { note: "five-voice shadow council deliberation with minority report; mints a citable shadow_reasoning DTU when persist:true (#12)" });

  // RAGAS-shaped answer evaluation (V1.1 R3 research-competitiveness gap):
  // atomic-claim decomposition -> entailment vs retrieved DTU context ->
  // Faithfulness / Answer-Relevancy / Context-Precision, folding in this
  // domain's own citation-resolution floor rather than re-scoring citations.
  // Deterministic by default; LLM-enhanced decomposition/entailment are
  // opt-in via useLLMDecompose/useLLMEntailment and degrade honestly.
  register("reason", "evaluate_answer", async (ctx, input = {}) => {
    const answer = input.answer ?? input.answerText;
    if (!answer || !String(answer).trim()) return { ok: false, reason: "no_answer" };
    const citationIds = input.citations || input.citationIds || input.dtuIds || [];
    return evaluateAnswer(String(answer), input.question || null, input.retrievedDtus || input.context || [], {
      db: ctx?.db,
      requesterId: ctx?.actor?.userId || null,
      citationIds: Array.isArray(citationIds)
        ? citationIds.map((c) => (typeof c === "object" && c ? c.id : c))
        : [],
      useLLMDecompose: input.useLLMDecompose === true,
      useLLMEntailment: input.useLLMEntailment === true,
      useCitationCouncil: input.useCitationCouncil === true,
    });
  }, {
    note: "RAGAS-shaped answer evaluation — atomic-claim decomposition, entailment vs retrieved DTU context, Faithfulness/Answer-Relevancy/Context-Precision, folding in reason.verify's citation-resolution floor for attribution",
    llmHint: true,
  });
}
