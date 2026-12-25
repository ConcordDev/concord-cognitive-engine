// Layer 13 — NPC-to-NPC ambient conversation.
//
// One concept: NPCs in the same world periodically initiate conversations
// with one another. The npc-conversation-initiator heartbeat scans for
// candidate pairs (cooldown-elapsed, same world, both spawned), picks up
// to MAX_PER_PASS, generates a grounded opener, and writes a row.
// Generated dialogue surfaces to nearby players via socket event. NPCs
// don't spam — pair cooldown is 30 minutes by default.
//
// LLM enhancement is opt-in via CONCORD_NPC_DIALOGUE_LLM=true. Without it
// the deterministic composer produces grounded prose that references
// faction tags + world id + a stable seed. The LLM path constrains the
// prompt to the seed context so the brain can't invent events.
//
// Public surface:
//   findConversationCandidates(db, worldId, opts)  -> Array<{a, b, ...ctx}>
//   composeDeterministicOpener(a, b, ctx)          -> string
//   tryInitiateConversation(db, worldId, opts)     -> {ok, conversationId? | reason}
//   getActiveConversations(db, worldId, limit)     -> Array<row>
//   sweepExpiredConversations(db)                  -> {ok, closed}

import crypto from "node:crypto";
import { isPeopleArchetype } from "../npc-kind.js";
import { composeExchange } from "../npc-conversation.js";

// Defaults — overridable via env. All durations in seconds.
const COOLDOWN_S = Number(process.env.CONCORD_NPC_DIALOGUE_COOLDOWN_S || 30 * 60); // 30 min
const TTL_S = Number(process.env.CONCORD_NPC_DIALOGUE_TTL_S || 15 * 60);            // 15 min before close
const MAX_PER_PASS = Number(process.env.CONCORD_NPC_DIALOGUE_MAX_PER_PASS || 3);
const MIN_NPCS_FOR_CONVERSATION = 2;

// ── Internal: seeded RNG so the same (world,pair,bucket) picks the same opener
function _seededInt(seed, mod) {
  const h = crypto.createHash("sha256").update(String(seed)).digest();
  return h.readUInt32BE(0) % mod;
}

// ── Candidate selection ───────────────────────────────────────────────────
export function findConversationCandidates(db, worldId, opts = {}) {
  if (!db || !worldId) return [];
  const limit = Math.max(1, Number(opts.limit) || MAX_PER_PASS);
  const cooldownAgo = Math.floor(Date.now() / 1000) - COOLDOWN_S;

  // Living, named people only — the old query took the first 200 rows by id
  // (dead NPCs and creatures included) and the opener printed their ids.
  const npcs = db.prepare(`
    SELECT id, npc_type, archetype, faction, state
      FROM world_npcs
     WHERE world_id = ? AND COALESCE(is_dead, 0) = 0
       AND COALESCE(spawn_method, '') <> 'quest'
     ORDER BY random()
     LIMIT 200
  `).all(worldId).filter((n) => {
    if (!isPeopleArchetype(n.archetype)) return false;
    let name = null;
    try { name = JSON.parse(n.state || "{}").name || null; } catch { /* malformed */ }
    n.name = name;
    return !!name && name !== n.archetype;
  });
  if (npcs.length < MIN_NPCS_FOR_CONVERSATION) return [];

  const candidates = [];
  for (let i = 0; i < npcs.length && candidates.length < limit; i++) {
    for (let j = i + 1; j < npcs.length && candidates.length < limit; j++) {
      // Sorted pair keys keep the cooldown lookup symmetric.
      const a = npcs[i].id < npcs[j].id ? npcs[i] : npcs[j];
      const b = npcs[i].id < npcs[j].id ? npcs[j] : npcs[i];

      const last = db.prepare(`
        SELECT MAX(opened_at) AS t
          FROM npc_conversations
         WHERE world_id = ? AND npc_a = ? AND npc_b = ?
      `).get(worldId, a.id, b.id);
      if (last?.t && last.t > cooldownAgo) continue;

      // Light context: faction tag if either NPC has one. Keeps the opener
      // grounded without doing per-pair JSON parsing on every iteration.
      let factionA = null;
      let factionB = null;
      try { factionA = JSON.parse(a.state || "{}").factionId || null; } catch { /* tolerate malformed state */ }
      try { factionB = JSON.parse(b.state || "{}").factionId || null; } catch { /* tolerate malformed state */ }

      factionA = factionA || a.faction || null;
      factionB = factionB || b.faction || null;
      candidates.push({
        a: a.id, b: b.id,
        nameA: a.name, nameB: b.name,
        workA: _work(a), workB: _work(b),
        factionA, factionB,
        sameFaction: !!(factionA && factionA === factionB),
        worldId,
      });
    }
  }
  return candidates;
}

const _work = (n) => [n.npc_type, n.archetype].find((w) => w && !["generic", "humanoid", "citizen"].includes(w)) || "trade";

// ── Deterministic opener (no LLM) ─────────────────────────────────────────
// Six grounded patterns; the seeded RNG selects one based on the pair +
// the current 30-minute bucket so the opener is stable for that bucket
// (a debug re-run produces the same output) but rotates over time.
const _OPENERS = [
  ({ a, b, ctx }) => `${a} pauses near ${b} and asks about the day's omens.`,
  ({ a, b, ctx }) => ctx.sameFaction
    ? `${a} nods to ${b}: "Anything strange in our quarter today?"`
    : `${a} watches ${b} from across the way, then steps over.`,
  ({ a, b }) => `${b} catches ${a}'s eye. They drift into a quiet exchange.`,
  ({ a, b, ctx }) => ctx.factionA
    ? `${a} mentions a rumour from ${ctx.factionA}; ${b} listens carefully.`
    : `${a} brings up the weather, then their shared work.`,
  ({ a, b }) => `${a} and ${b} fall into easy conversation about the city.`,
  ({ a, b, ctx }) => `${a} asks ${b}: "Have you heard from the council lately?"`,
];

export function composeDeterministicOpener(a, b, ctx = {}) {
  const seed = `${ctx.worldId || "world"}:${a}:${b}:${Math.floor(Date.now() / (30 * 60 * 1000))}`;
  const idx = _seededInt(seed, _OPENERS.length);
  return _OPENERS[idx]({ a, b, ctx });
}

// ── Insert one conversation ───────────────────────────────────────────────
function _insertConversation(db, { worldId, a, b, opener, messages: lines, composer, seedContext }) {
  const now = Math.floor(Date.now() / 1000);
  const id = `conv_${crypto.randomBytes(10).toString("hex")}`;
  const expiresAt = now + TTL_S;
  const messages = Array.isArray(lines) && lines.length
    ? lines.map((m) => ({ ...m, at: now }))
    : [{ from: a, to: b, text: opener, at: now }];
  db.prepare(`
    INSERT INTO npc_conversations
      (id, world_id, npc_a, npc_b, opened_at, last_msg_at, expires_at, status, composer, seed_context_json, messages_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `).run(id, worldId, a, b, now, now, expiresAt, composer, JSON.stringify(seedContext || {}), JSON.stringify(messages));
  return { id, expiresAt, opener, messages };
}

// Brain-wiring audit (2026-07-20) — CONCORD_NPC_DIALOGUE_LLM previously
// only changed the persisted `composer` label string ("llm_or_fallback" vs
// "deterministic") — no LLM call existed anywhere in this file, so the flag
// did nothing and the "llm_or_fallback" label was actively misleading (this
// repo's own "honest by construction" invariant: a label claiming LLM
// composition when the content is always deterministic is a fabrication).
// Real LLM path, same shape as dream-engine.js/forward-sim.js's fix: try
// with a short timeout, fall back to the deterministic opener on any
// failure, and label the composer with what ACTUALLY happened, not what
// was merely attempted.
async function _llmOpener(a, b, ctx) {
  try {
    const { ollamaChat } = await import("../inference/ollama-client.js");
    const sys = `You write a single short opening line of ambient dialogue between two NPCs who are about to talk. One sentence, in the format: ${a}: "..." Grounded in their factions if given; never invent plot facts beyond what's provided. No narration, no quotes around the whole line, just the line itself.`;
    const userMsg = `${a} (faction: ${ctx.factionA || "none"}) meets ${b} (faction: ${ctx.factionB || "none"}), same faction: ${!!ctx.sameFaction}.`;
    // Abort the underlying fetch at the timeout (audit 2026-07-27): the old
    // Promise.race timer rejected the CALLER at 6s but never cancelled the
    // request — ollamaChat's own 30s default kept the subconscious brain's
    // single NUM_PARALLEL slot occupied for up to 24 more seconds per
    // "timed out" opener, starving real work on that instance.
    const result = await ollamaChat("subconscious", [
      { role: "system", content: sys },
      { role: "user", content: userMsg },
    ], { signal: AbortSignal.timeout(6000) });
    if (!result?.ok || typeof result.text !== "string") return null;
    const text = result.text.trim();
    if (text.length < 5 || text.length > 300) return null;
    return text;
  } catch {
    return null;
  }
}

// ── Public: try to initiate one conversation in a world ───────────────────
export async function tryInitiateConversation(db, worldId, opts = {}) {
  if (!db || !worldId) return { ok: false, reason: "missing_db_or_world" };
  const candidates = findConversationCandidates(db, worldId, { limit: 1 });
  if (candidates.length === 0) return { ok: false, reason: "no_candidates" };
  const c = candidates[0];

  let opener = null;
  let composer = "deterministic";
  if (process.env.CONCORD_NPC_DIALOGUE_LLM === "true") {
    opener = await _llmOpener(c.nameA || c.a, c.nameB || c.b, c);
    if (opener) composer = "llm";
  }
  let messages = null;
  if (!opener) {
    messages = composeExchange(
      { id: c.a, name: c.nameA || c.a, work: c.workA || "", faction: c.factionA },
      { id: c.b, name: c.nameB || c.b, work: c.workB || "", faction: c.factionB },
      { segment: opts.segment, seed: String(Math.floor(Date.now() / (30 * 60 * 1000))) },
    );
    opener = messages[0].text;
  }

  try {
    const inserted = _insertConversation(db, {
      worldId, a: c.a, b: c.b, opener, messages, composer,
      seedContext: { factionA: c.factionA, factionB: c.factionB, sameFaction: c.sameFaction },
    });
    const nameA = c.nameA || null;
    const nameB = c.nameB || null;
    // The whole exchange as spoken lines, so a client can play it out. An LLM
    // opener is a single line, sent as exactly that.
    const lines = Array.isArray(messages) && messages.length
      ? messages.map((m) => ({ from: (m.from === c.a ? nameA : nameB) || m.from, text: m.text }))
      : [{ from: nameA || c.a, text: opener }];
    return { ok: true, conversationId: inserted.id, opener, npcA: c.a, npcB: c.b, nameA, nameB, lines, expiresAt: inserted.expiresAt };
  } catch (e) {
    return { ok: false, reason: "insert_failed", error: String(e?.message || e) };
  }
}

// ── Active list (for UI / nearby-player surface) ──────────────────────────
export function getActiveConversations(db, worldId, limit = 20) {
  if (!db || !worldId) return [];
  const now = Math.floor(Date.now() / 1000);
  return db.prepare(`
    SELECT id, world_id, npc_a, npc_b, opened_at, expires_at, composer, messages_json
      FROM npc_conversations
     WHERE world_id = ? AND status = 'active' AND expires_at > ?
     ORDER BY opened_at DESC
     LIMIT ?
  `).all(worldId, now, Math.max(1, Number(limit) || 20)).map(row => ({
    ...row,
    messages: (() => { try { return JSON.parse(row.messages_json); } catch { return []; } })(),
  }));
}

// ── GC sweep (closes expired) ─────────────────────────────────────────────
// At most `limit` per call: a backlog closed in one statement would hold the
// database for as long as it takes.
export function sweepExpiredConversations(db, { limit = 1000 } = {}) {
  if (!db) return { ok: false, reason: "no_db" };
  const now = Math.floor(Date.now() / 1000);
  const result = db.prepare(`
    UPDATE npc_conversations
       SET status = 'closed'
     WHERE rowid IN (SELECT rowid FROM npc_conversations
                      WHERE status = 'active' AND expires_at <= ? LIMIT ?)
  `).run(now, limit);
  return { ok: true, closed: result.changes };
}

export const _internal = { COOLDOWN_S, TTL_S, MAX_PER_PASS, MIN_NPCS_FOR_CONVERSATION };
