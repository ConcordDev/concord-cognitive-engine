// server/lib/brain-training/interaction-log.js
//
// Logs every brain call into brain_interactions. The "outcome" column
// stays 'pending' until a heartbeat resolver later determines whether
// the response proved useful (cited, fixed an error, survived
// consolidation, etc.). Useful interactions become training data.
//
// This module is deliberately fail-safe: if the DB write throws, the
// brain call still completes — logging never blocks user-facing flow.
//
// What gets stored:
//   default          metadata only, train_consented = 0. Brain, user,
//                    domain, latency, token counts, and message/character
//                    counts. No prompt text, no answer text, no prompt hash
//                    (a hash of a short prompt can be brute-forced back to
//                    the text).
//   user said yes    only for a user who answered yes to the current
//                    consent question (./user-consent.js) AND only for a
//                    call to the repair brain or coding work: the prompt
//                    and answer with credentials and PII patterns replaced
//                    by [redacted:<kind>] (outbound-content-guard.js),
//                    train_consented = 1.
// No operator setting stores content without the user's yes.
// CONCORD_BRAIN_LOG_CONTENT=off turns content storage off for everyone.

import crypto from "crypto";
import { redactDeep } from "../outbound-content-guard.js";
import { hasTrainingConsent, inConsentScope } from "./user-consent.js";

export const METADATA_ONLY_HASH = "metadata_only";

/**
 * "redacted" when this call may be stored: the user said yes, the call is
 * a repair-brain or coding call, and the operator has not switched content
 * storage off. Otherwise "metadata".
 */
export function brainLogContentMode(db, { brainId, userId, domain } = {}) {
  if (String(process.env.CONCORD_BRAIN_LOG_CONTENT || "").trim().toLowerCase() === "off") return "metadata";
  if (!userId || !inConsentScope(brainId, domain)) return "metadata";
  return hasTrainingConsent(db, userId) ? "redacted" : "metadata";
}

function _charCount(v) {
  if (v == null) return 0;
  if (typeof v === "string") return v.length;
  try { return JSON.stringify(v).length; } catch { return 0; }
}

/** The words of an answer, whether it was logged as text or as { content }. */
function _answerText(response) {
  if (response == null) return "";
  if (typeof response === "string") return response.trim();
  const text = response.content ?? response.text ?? response.finalText;
  return typeof text === "string" ? text.trim() : JSON.stringify(response);
}

/** True when a stored row's answer was missing or blank. */
function _answerWasEmpty(row) {
  const meta = _safeParse(row.prompt_json);
  if (row.response_json == null && meta?.stored === false) {
    // Text is not kept; the count of the answer's characters is. Rows from
    // before answerChars have only the size of the whole response record.
    return Number(meta.answerChars ?? meta.responseChars) === 0;
  }
  return _answerText(_safeParse(row.response_json)) === "";
}

/** A lens or domain id ("game-design", "chat"), or null. Never a sentence. */
function _domainName(domain) {
  return typeof domain === "string" && /^[\w.:/-]{1,64}$/.test(domain) ? domain : null;
}

function _messageCount(prompt) {
  if (Array.isArray(prompt)) return prompt.length;
  if (Array.isArray(prompt?.messages)) return prompt.messages.length;
  return prompt == null ? 0 : 1;
}

const VALID_BRAINS = new Set([
  "conscious",
  "subconscious",
  "utility",
  "repair",
  "multimodal",
  "lattice",
]);

const VALID_OUTCOMES = new Set(["pending", "positive", "negative", "neutral", "expired"]);

/**
 * Log a single brain interaction. Never throws — returns null on failure.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.brainId       — one of VALID_BRAINS
 * @param {string|null} opts.userId   — nullable for system-internal calls
 * @param {object|string} opts.prompt — the input (object will be JSON-stringified)
 * @param {object|string|null} opts.response
 * @param {string|null} opts.domain   — lens / domain that triggered the call.
 *                                       A short name; anything else is stored as null.
 * @param {number} opts.latencyMs
 * @param {number} opts.tokensIn
 * @param {number} opts.tokensOut
 * @returns {string|null} interaction id, or null on failure
 */
export function logBrainInteraction(db, opts = {}) {
  if (!db) return null;
  if (!opts.brainId || !VALID_BRAINS.has(opts.brainId)) return null;
  const domain = _domainName(opts.domain);
  try {
    const id = `bi_${crypto.randomBytes(8).toString("hex")}`;
    let promptJson; let responseJson; let promptHash;
    const store = brainLogContentMode(db, { ...opts, domain }) === "redacted";
    if (store) {
      const prompt = redactDeep(opts.prompt ?? null);
      const response = opts.response == null ? null : redactDeep(opts.response);
      promptJson = typeof prompt === "string" ? prompt : JSON.stringify(prompt);
      responseJson = response == null ? null : (typeof response === "string" ? response : JSON.stringify(response));
      promptHash = crypto.createHash("sha256").update(promptJson).digest("hex");
    } else {
      // prompt_json is NOT NULL (migration 109): store counts, never text.
      promptJson = JSON.stringify({
        stored: false,
        messages: _messageCount(opts.prompt),
        promptChars: _charCount(opts.prompt),
        responseChars: _charCount(opts.response),
        answerChars: _answerText(opts.response).length,
      });
      responseJson = null;
      promptHash = METADATA_ONLY_HASH;
    }
    db.prepare(
      `INSERT INTO brain_interactions
        (id, brain_id, user_id, prompt_hash, prompt_json, response_json,
         domain, latency_ms, tokens_in, tokens_out, outcome, train_consented)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).run(
      id,
      opts.brainId,
      opts.userId ?? null,
      promptHash,
      promptJson,
      responseJson,
      domain,
      Number.isFinite(opts.latencyMs) ? Math.round(opts.latencyMs) : null,
      Number.isFinite(opts.tokensIn) ? Math.round(opts.tokensIn) : null,
      Number.isFinite(opts.tokensOut) ? Math.round(opts.tokensOut) : null,
      store ? 1 : 0,
    );
    return id;
  } catch (_e) {
    return null;
  }
}

/**
 * Record the outcome of a brain interaction. Called by the resolver
 * heartbeat once an outcome can be inferred (citation appeared,
 * error stayed fixed, synthesis got promoted to MEGA, etc.).
 * An empty answer is never positive, whatever happened after it.
 */
export function resolveBrainInteraction(db, interactionId, outcome, signal) {
  if (!db || !interactionId) return false;
  if (!VALID_OUTCOMES.has(outcome)) return false;
  try {
    if (outcome === "positive") {
      const row = db.prepare("SELECT prompt_json, response_json FROM brain_interactions WHERE id = ?").get(interactionId);
      if (row && _answerWasEmpty(row)) {
        outcome = "negative";
        signal = { ...signal, reason: "empty_response" };
      }
    }
    const r = db.prepare(
      `UPDATE brain_interactions
          SET outcome = ?, outcome_signal = ?, outcome_at = unixepoch()
        WHERE id = ? AND outcome = 'pending'`,
    ).run(outcome, JSON.stringify(signal ?? null), interactionId);
    return r.changes > 0;
  } catch (_e) {
    return false;
  }
}

/**
 * Build a positive-outcome corpus for a given brain. Returns
 * (prompt, response) pairs ready for fine-tuning or in-context
 * Modelfile baking.
 *
 * @param {object} db
 * @param {string} brainId
 * @param {object} [opts]
 * @param {number} [opts.max=200]   — cap per-call (default 200 examples)
 * @param {number} [opts.minLatencyMs=0]  — exclude super-fast cached responses
 * @param {number} [opts.sinceTs]   — only interactions newer than this unixepoch
 */
export function buildPositiveCorpus(db, brainId, opts = {}) {
  if (!db || !VALID_BRAINS.has(brainId)) return [];
  const max = Math.max(1, Math.min(opts.max ?? 200, 5000));
  const minLatency = Math.max(0, opts.minLatencyMs ?? 0);
  const sinceTs = Number.isFinite(opts.sinceTs) ? opts.sinceTs : 0;

  const rows = db.prepare(
    `SELECT prompt_json, response_json, domain, tokens_in, tokens_out
       FROM brain_interactions
      WHERE brain_id = ?
        AND outcome = 'positive'
        AND train_consented = 1
        AND response_json IS NOT NULL
        AND COALESCE(latency_ms, 0) >= ?
        AND created_at >= ?
      ORDER BY created_at DESC
      LIMIT ?`,
  ).all(brainId, minLatency, sinceTs, max);

  return rows.map((r) => ({
    prompt: _safeParse(r.prompt_json),
    response: _safeParse(r.response_json),
    domain: r.domain,
    tokensIn: r.tokens_in,
    tokensOut: r.tokens_out,
  }));
}

/**
 * Per-brain corpus statistics (counts and ratios). Used by the
 * /api/brains/stats endpoint and the daily training scheduler to
 * decide whether each brain has enough corpus to retrain.
 */
export function getBrainCorpusStats(db) {
  if (!db) return { brains: [] };
  const brains = [];
  for (const brainId of VALID_BRAINS) {
    try {
      const total = db.prepare(
        `SELECT COUNT(*) AS c FROM brain_interactions WHERE brain_id = ?`,
      ).get(brainId).c;
      const positive = db.prepare(
        `SELECT COUNT(*) AS c FROM brain_interactions
          WHERE brain_id = ? AND outcome = 'positive'`,
      ).get(brainId).c;
      const consented = db.prepare(
        `SELECT COUNT(*) AS c FROM brain_interactions
          WHERE brain_id = ? AND train_consented = 1`,
      ).get(brainId).c;
      const pending = db.prepare(
        `SELECT COUNT(*) AS c FROM brain_interactions
          WHERE brain_id = ? AND outcome = 'pending'`,
      ).get(brainId).c;
      brains.push({ brainId, total, positive, consented, pending });
    } catch (_e) {
      // Migration may not have run yet on a stale DB.
    }
  }
  return { brains };
}

function _safeParse(s) {
  if (s == null) return null;
  try { return JSON.parse(s); } catch { return s; }
}

/**
 * Outcome resolver — walks pending interactions and infers an outcome
 * from observed signals. Designed to be called from a heartbeat tick
 * (~every 5-15 minutes) so resolution happens within hours of the call.
 *
 * Resolution heuristics (conservative defaults; refine over time):
 *   - 'negative' if the answer was empty.
 *   - 'positive' if the same user made another brain call within 30 min
 *     of this one (engagement signal: they kept using the platform).
 *   - 'expired' if the row is older than 7 days and still pending
 *     (no signal collected in time).
 *   - Otherwise: leave pending (more time may produce a signal).
 *
 * Future signal sources (not wired here yet — placeholders for upgrade):
 *   - Citation: a DTU created near the response time was later cited
 *   - Repair: the error in the prompt context didn't recur within 24h
 *   - Synthesis: subconscious output was promoted to MEGA
 *   - User-thumbed: explicit user feedback (👍/👎) on the response
 *
 * @param {object} db
 * @param {object} [opts]
 * @param {number} [opts.batchSize=200] — max rows to walk per call
 * @param {number} [opts.engagementWindowSec=1800] — 30min default
 * @param {number} [opts.expireAfterSec=604800] — 7 days default
 * @returns {{ scanned: number, positive: number, negative: number, expired: number, stillPending: number }}
 */
export function resolvePendingOutcomes(db, opts = {}) {
  if (!db) return { scanned: 0, positive: 0, negative: 0, expired: 0, stillPending: 0 };
  const batchSize = Math.max(1, Math.min(opts.batchSize ?? 200, 5000));
  const engageSec = Math.max(60, opts.engagementWindowSec ?? 1800);
  const expireSec = Math.max(3600, opts.expireAfterSec ?? 7 * 86400);
  const now = Math.floor(Date.now() / 1000);

  let positive = 0;
  let negative = 0;
  let expired = 0;
  let stillPending = 0;
  let scanned = 0;

  // Pull oldest pending rows first (give them more time to accumulate signal,
  // and ensures resolver progresses through the backlog rather than getting
  // stuck on a hot tail).
  const rows = db.prepare(
    `SELECT id, brain_id, user_id, created_at, prompt_json, response_json
       FROM brain_interactions
      WHERE outcome = 'pending'
      ORDER BY created_at ASC
      LIMIT ?`,
  ).all(batchSize);

  const followUpStmt = db.prepare(
    `SELECT 1 FROM brain_interactions
      WHERE user_id = ?
        AND created_at > ?
        AND created_at <= ?
        AND id != ?
      LIMIT 1`,
  );

  for (const r of rows) {
    scanned++;
    const ageSec = now - r.created_at;
    if (ageSec >= expireSec) {
      const ok = resolveBrainInteraction(db, r.id, "expired", { reason: "age_exceeded", ageSec });
      if (ok) expired++;
      continue;
    }
    if (_answerWasEmpty(r)) {
      if (resolveBrainInteraction(db, r.id, "negative", { reason: "empty_response" })) negative++;
      continue;
    }
    // Engagement check: only meaningful when we can attribute follow-ups
    // to the same user. System-internal calls (user_id null) can't be
    // engagement-resolved this way — leave them pending until expire.
    if (r.user_id) {
      const followUpEnd = r.created_at + engageSec;
      // Don't resolve as positive until the engagement window has fully
      // elapsed — otherwise we resolve on a "yes they made one quick call"
      // signal that may not actually mean satisfaction.
      if (now < followUpEnd) { stillPending++; continue; }
      const followUp = followUpStmt.get(r.user_id, r.created_at, followUpEnd, r.id);
      if (followUp) {
        const ok = resolveBrainInteraction(db, r.id, "positive", { reason: "engagement_followup", windowSec: engageSec });
        if (ok) positive++;
      } else {
        stillPending++;
      }
    } else {
      stillPending++;
    }
  }

  return { scanned, positive, negative, expired, stillPending };
}

export const _internal = { VALID_BRAINS, VALID_OUTCOMES };

/**
 * Strip stored prompt/answer text from existing rows, keeping metadata
 * (brain, user, domain, latency, tokens, outcome). Dry run unless
 * `apply` is true. Returns counts only, never content.
 *
 * @param {object} db
 * @param {{ apply?: boolean }} [opts]
 * @returns {{ ok: boolean, withContent: number, scrubbed: number, error?: string }}
 */
export function scrubStoredBrainContent(db, opts = {}) {
  if (!db) return { ok: false, withContent: 0, scrubbed: 0, error: "no_db" };
  try {
    const withContent = db.prepare(
      "SELECT COUNT(*) AS c FROM brain_interactions WHERE prompt_hash IS NOT ? OR response_json IS NOT NULL",
    ).get(METADATA_ONLY_HASH).c;
    if (!opts.apply) return { ok: true, withContent, scrubbed: 0 };
    const placeholder = JSON.stringify({ stored: false, scrubbed: true });
    const r = db.prepare(
      "UPDATE brain_interactions SET prompt_json = ?, response_json = NULL, prompt_hash = ? WHERE prompt_hash IS NOT ? OR response_json IS NOT NULL",
    ).run(placeholder, METADATA_ONLY_HASH, METADATA_ONLY_HASH);
    return { ok: true, withContent, scrubbed: r.changes };
  } catch (e) {
    return { ok: false, withContent: 0, scrubbed: 0, error: "brain_interactions_unavailable" };
  }
}
