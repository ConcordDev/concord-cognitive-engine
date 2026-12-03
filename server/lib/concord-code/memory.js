// CC-MEM-05 / 06 / 08: Concord Code pattern memory.
//
// Retrieval (MEM-05): before a fix, look up patterns by failure signature (exact)
// and by text overlap, and return at most 8 evidence items shaped like the cockpit
// packet's evidence ({ id, title, snippet ≤ 240, source: "memory", origin }).
// Retrieval is EVIDENCE for the model, never an auto-applied patch.
//
// Learner (MEM-06): a private pattern is created only from that user's VERIFIED fix.
// FIXED_PENDING_VERIFY (FPV), OPEN and anything else create nothing.
//
// Weights (MEM-08): reopen ×0.5, re-verify +0.25 (cap 2), floor 0.05. A pattern at the
// floor is still stored (its history is evidence) but no longer retrieved.
//
// Tenancy: private patterns are readable only by their owner. Seed patterns
// (owner "__CONCORD__", from the scrubbed and signed-off seed, CC-MEM-04) are
// read-only to everyone. Every read takes the caller's userId; there is no
// "read all" path.
//
// Text match is token overlap (Jaccard over word tokens), NOT embeddings. An
// embedding matcher can be passed in as `similarity`; until one is, results say
// match: "text-overlap" so nobody mistakes it for semantic search.
//
// This module holds no flag of its own: callers gate it with
// CONCORD_CODE_MEMORY_SEED / CONCORD_CODE_MEMORY_PRIVATE (default off).

export const SEED_OWNER = "__CONCORD__";
export const MAX_EVIDENCE = 8;
export const SNIPPET_MAX = 240;
export const WEIGHT = Object.freeze({ initial: 1, reopenFactor: 0.5, reverifyBoost: 0.25, cap: 2, floor: 0.05 });
const MIN_TEXT_SCORE = 0.15;

const STOP = new Set("the a an and or of to in on for is was it this that with as at by be from not no fix fixed bug when".split(" "));
export function tokens(text) {
  return new Set(String(text || "").toLowerCase().split(/[^a-z0-9_]+/).filter((t) => t.length > 2 && !STOP.has(t)));
}
export function textOverlap(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n);
}

/** Weight after a sequence of feedback events ("reopen" | "reverify"). */
export function nextWeight(w, event) {
  if (event === "reopen") return Math.max(WEIGHT.floor, w * WEIGHT.reopenFactor);
  if (event === "reverify") return w <= WEIGHT.floor ? w : Math.min(WEIGHT.cap, w + WEIGHT.reverifyBoost);
  return w;
}

function clip(s, n) { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; }

export function createPatternMemory({ similarity = textOverlap, now = () => Date.now() } = {}) {
  /** @type {Map<string, object>} */
  const patterns = new Map();
  let seq = 0;

  function visibleTo(p, userId) { return p.owner === SEED_OWNER || (userId && p.owner === userId); }

  /** CC-MEM-04 hands scrubbed, signed-off seed records here. Read-only afterwards. */
  function loadSeed(records, { signedOff } = {}) {
    if (signedOff !== true) return { ok: false, reason: "seed_not_signed_off" };
    let n = 0;
    for (const r of records || []) {
      if (!r?.ticket_id || !r?.fix_note) continue;
      const id = `seed:${r.ticket_id}`;
      patterns.set(id, Object.freeze({ id, owner: SEED_OWNER, origin: "seed", signature: r.signature || null, title: clip(r.title || r.ticket_id, 120), text: clip(r.fix_note, 2000), weight: WEIGHT.initial, events: Object.freeze([]), sourceTicket: r.ticket_id }));
      n++;
    }
    return { ok: true, loaded: n };
  }

  /** CC-MEM-06: learn from one fix. Only a VERIFIED fix by this user creates a private pattern. */
  function learn({ userId, ticketId, status, signature, title, fixNote }) {
    if (!userId || userId === SEED_OWNER) return { ok: false, reason: "bad_owner" };
    if (status !== "VERIFIED") return { ok: false, reason: "not_verified" };
    if (!fixNote) return { ok: false, reason: "no_fix_note" };
    const existing = [...patterns.values()].find((p) => p.owner === userId && p.sourceTicket === ticketId);
    if (existing) return applyFeedback({ userId, patternId: existing.id, event: "reverify" });
    const id = `pm:${userId}:${++seq}`;
    patterns.set(id, { id, owner: userId, origin: "private", signature: signature || null, title: clip(title || ticketId, 120), text: clip(fixNote, 2000), weight: WEIGHT.initial, events: [], sourceTicket: ticketId, createdAt: now() });
    return { ok: true, patternId: id, created: true };
  }

  /** CC-MEM-08: reopen / reverify on the caller's own pattern. Seed patterns are read-only. */
  function applyFeedback({ userId, patternId, event }) {
    const p = patterns.get(patternId);
    if (!p || !visibleTo(p, userId)) return { ok: false, reason: "not_found" };
    if (p.owner === SEED_OWNER) return { ok: false, reason: "seed_read_only" };
    if (p.owner !== userId) return { ok: false, reason: "not_found" };
    if (event !== "reopen" && event !== "reverify") return { ok: false, reason: "bad_event" };
    p.weight = nextWeight(p.weight, event);
    p.events.push({ event, at: now() });
    return { ok: true, patternId, weight: p.weight };
  }

  /** CC-MEM-05: evidence for one ticket, for this user only. */
  function retrieve({ userId, signature, text, seed = true, priv = true, limit = MAX_EVIDENCE }) {
    const n = Math.max(0, Math.min(MAX_EVIDENCE, Number(limit) || 0));
    const hits = [];
    for (const p of patterns.values()) {
      if (!visibleTo(p, userId)) continue;
      if (p.origin === "seed" && !seed) continue;
      if (p.origin === "private" && !priv) continue;
      if (p.weight <= WEIGHT.floor) continue;
      const exact = !!(signature && p.signature && p.signature === signature);
      const sim = text ? similarity(text, `${p.title} ${p.text}`) : 0;
      if (!exact && sim < MIN_TEXT_SCORE) continue;
      hits.push({ p, score: (exact ? 1 : 0) + sim, match: exact ? "signature" : "text-overlap" });
    }
    hits.sort((a, b) => b.score * b.p.weight - a.score * a.p.weight || a.p.id.localeCompare(b.p.id));
    return hits.slice(0, n).map(({ p, match, score }) => ({
      id: p.id, title: p.title, snippet: clip(p.text, SNIPPET_MAX), source: "memory", origin: p.origin, match,
      score: Math.round(score * 1000) / 1000, weight: p.weight,
    }));
  }

  function get({ userId, patternId }) {
    const p = patterns.get(patternId);
    return p && visibleTo(p, userId) ? { ...p, events: [...p.events] } : null;
  }

  return { loadSeed, learn, applyFeedback, retrieve, get, size: () => patterns.size };
}
