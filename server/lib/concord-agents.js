// Concord Agents: shared agent gateway core.
//
// One shared agent serves every hosted business. Routing identity is
// ALWAYS the random business id — display names are labels only and
// are never matched, compared, or used to route. The gateway is the
// sole authority on tenant: it stamps business_id from the bound
// conversation, and any tenant id supplied inside a message payload
// is ignored (see handleGatewayMessage).
//
// Pairing codes and MCP credentials are stored hashed. Branded-agent
// channel tokens are stored sealed (AES-256-GCM) under an operator
// env key, never in plaintext. No pricing, provider, or operator
// details live in this module; upstream keys stay in the side-car.

import crypto from "node:crypto";

const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function randomFrom(alphabet, n) {
  const bytes = crypto.randomBytes(n);
  let out = "";
  for (let i = 0; i < n; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function newBusinessId() {
  return `${randomFrom(ID_ALPHABET, 2)}-${randomFrom(ID_ALPHABET, 6)}`;
}

export function slugify(name) {
  const base = String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "business";
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function timingSafeEqualHex(a, b) {
  const ba = Buffer.from(String(a || ""), "hex");
  const bb = Buffer.from(String(b || ""), "hex");
  return ba.length === bb.length && ba.length > 0 &&
    crypto.timingSafeEqual(ba, bb);
}

export function ensureAgentTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_businesses (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      profile_json TEXT NOT NULL DEFAULT '{}',
      persona_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active'
        CHECK(status IN ('active','paused','disabled')),
      retention_days INTEGER NOT NULL DEFAULT 90,
      branded_token_sealed TEXT,
      sms_enabled INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS agent_pairing_codes (
      code_hash TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES agent_businesses(id),
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      revoked_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS agent_owner_bindings (
      business_id TEXT NOT NULL REFERENCES agent_businesses(id),
      channel TEXT NOT NULL CHECK(channel IN ('telegram','sms')),
      channel_user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      revoked_at INTEGER,
      PRIMARY KEY (business_id, channel, channel_user_id)
    );
    CREATE TABLE IF NOT EXISTS agent_conversations (
      channel TEXT NOT NULL,
      channel_user_id TEXT NOT NULL,
      business_id TEXT NOT NULL REFERENCES agent_businesses(id),
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      last_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (channel, channel_user_id, business_id)
    );
    CREATE TABLE IF NOT EXISTS agent_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      channel_user_id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('customer','agent','owner','system')),
      text TEXT NOT NULL,
      at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE INDEX IF NOT EXISTS idx_agent_messages_conv
      ON agent_messages(channel, channel_user_id, business_id, at);
    CREATE TABLE IF NOT EXISTS agent_leads (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      channel_user_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS agent_escalations (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      channel_user_id TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      delivered INTEGER NOT NULL DEFAULT 0,
      at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS agent_pending_confirmations (
      channel TEXT NOT NULL,
      channel_user_id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      action_json TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (channel, channel_user_id, business_id)
    );
    CREATE TABLE IF NOT EXISTS agent_mcp_credentials (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL REFERENCES agent_businesses(id),
      secret_hash TEXT NOT NULL,
      tier TEXT NOT NULL DEFAULT 'hosted',
      revoked_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS agent_pairing_attempts (
      channel TEXT NOT NULL, channel_user_id TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL,
      PRIMARY KEY (channel, channel_user_id)
    );
    CREATE TABLE IF NOT EXISTS agent_chat_bindings (
      channel TEXT NOT NULL,
      channel_user_id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      bound_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (channel, channel_user_id)
    );
  `);
}

function parseJson(text, fallback = {}) {
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : fallback;
  } catch { return fallback; }
}

function rowToBusiness(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.display_name,
    profile: parseJson(row.profile_json),
    persona: parseJson(row.persona_json),
    status: row.status,
    retentionDays: row.retention_days,
    smsEnabled: !!row.sms_enabled,
    branded: !!row.branded_token_sealed,
    createdAt: row.created_at,
  };
}

export function createBusiness(db, { displayName, slug, profile = {}, persona = {}, retentionDays = 90 } = {}) {
  ensureAgentTables(db);
  const name = String(displayName || "").trim().slice(0, 120);
  if (!name) throw new Error("display_name_required");
  const wanted = slugify(slug || name);
  let candidate = wanted;
  for (let i = 2; ; i++) {
    const taken = db.prepare("SELECT 1 FROM agent_businesses WHERE slug = ?").get(candidate);
    if (!taken) break;
    candidate = `${wanted}-${i}`;
    if (i > 999) throw new Error("slug_exhausted");
  }
  let id = newBusinessId();
  while (db.prepare("SELECT 1 FROM agent_businesses WHERE id = ?").get(id)) id = newBusinessId();
  const retention = Math.min(365, Math.max(1, Math.floor(retentionDays) || 90));
  db.prepare(`INSERT INTO agent_businesses
    (id, slug, display_name, profile_json, persona_json, retention_days)
    VALUES (?, ?, ?, ?, ?, ?)`).run(
    id, candidate, name, JSON.stringify(profile || {}),
    JSON.stringify(persona || {}), retention);
  return getBusiness(db, id);
}

export function getBusiness(db, id) {
  ensureAgentTables(db);
  return rowToBusiness(db.prepare("SELECT * FROM agent_businesses WHERE id = ?").get(String(id || "")));
}

export function getBusinessBySlug(db, slug) {
  ensureAgentTables(db);
  return rowToBusiness(db.prepare("SELECT * FROM agent_businesses WHERE slug = ?")
    .get(slugify(slug)));
}

export function updateBusiness(db, id, patch = {}) {
  ensureAgentTables(db);
  const biz = getBusiness(db, id);
  if (!biz) return null;
  const profile = patch.profile ? { ...biz.profile, ...patch.profile } : biz.profile;
  const persona = patch.persona ? { ...biz.persona, ...patch.persona } : biz.persona;
  const status = ["active", "paused", "disabled"].includes(patch.status)
    ? patch.status : biz.status;
  db.prepare(`UPDATE agent_businesses SET profile_json = ?, persona_json = ?,
    status = ? WHERE id = ?`).run(
    JSON.stringify(profile), JSON.stringify(persona), status, id);
  return getBusiness(db, id);
}

// ---- Public links -------------------------------------------------------

export function agentUsername(env = process.env) {
  const u = String(env.CONCORD_AGENT_TELEGRAM_USERNAME || "").replace(/^@/, "");
  return /^[A-Za-z0-9_]{5,32}$/.test(u) ? u : null;
}

export function publicLink(business, env = process.env) {
  const origin = String(env.CONCORD_PUBLIC_ORIGIN || "https://concord-os.org")
    .replace(/\/+$/, "");
  return `${origin}/a/${business.slug}`;
}

export function channelLink(business, env = process.env) {
  const username = agentUsername(env);
  if (!username) return null;
  // Customers see the slug link; routing underneath is the business id.
  return `https://t.me/${username}?start=${encodeURIComponent(business.id)}`;
}

export function buttonSnippet(business, env = process.env) {
  const href = publicLink(business, env);
  const name = business.displayName.replace(/[<>&"]/g, "");
  return `<a href="${href}" target="_blank" rel="noopener">Chat with ${name}</a>`;
}

// ---- Pairing + owner bindings ------------------------------------------

export function issuePairingCode(db, businessId, { ttlSeconds = 24 * 3600, now = Math.floor(Date.now() / 1000) } = {}) {
  ensureAgentTables(db);
  if (!getBusiness(db, businessId)) throw new Error("business_not_found");
  const code = `CNC-${randomFrom(CODE_ALPHABET, 4)}-${randomFrom(CODE_ALPHABET, 4)}-${randomFrom(CODE_ALPHABET, 4)}`;
  db.prepare(`INSERT INTO agent_pairing_codes (code_hash, business_id, expires_at)
    VALUES (?, ?, ?)`).run(sha256(code), businessId, now + ttlSeconds);
  return { code, expiresAt: now + ttlSeconds };
}

export function revokePairingCodes(db, businessId, now = Math.floor(Date.now() / 1000)) {
  ensureAgentTables(db);
  return db.prepare(`UPDATE agent_pairing_codes SET revoked_at = ?
    WHERE business_id = ? AND used_at IS NULL AND revoked_at IS NULL`)
    .run(now, businessId).changes;
}

const PAIRING_RE = /^CNC-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/;

export function looksLikePairingCode(text) {
  return PAIRING_RE.test(String(text || "").trim().toUpperCase());
}

/** Redeem a pairing code. Single-use: the burn and the binding are one
 * transaction, so a replayed code can never bind a second account. */
export function redeemPairingCode(db, code, channel, channelUserId, now = Math.floor(Date.now() / 1000)) {
  ensureAgentTables(db);
  const clean = String(code || "").trim().toUpperCase();
  if (!PAIRING_RE.test(clean)) return { ok: false, error: "invalid_code" };
  const hash = sha256(clean);
  const att = db.prepare(`SELECT * FROM agent_pairing_attempts
    WHERE channel = ? AND channel_user_id = ?`).get(channel, String(channelUserId));
  if (att && now - att.window_start < 3600 && att.attempts >= 10) {
    return { ok: false, error: "too_many_attempts" };
  }
  db.prepare(`INSERT INTO agent_pairing_attempts
    (channel, channel_user_id, attempts, window_start) VALUES (?, ?, 1, ?)
    ON CONFLICT(channel, channel_user_id) DO UPDATE SET
      attempts = CASE WHEN ? - window_start >= 3600 THEN 1 ELSE attempts + 1 END,
      window_start = CASE WHEN ? - window_start >= 3600 THEN ? ELSE window_start END`)
    .run(channel, String(channelUserId), now, now, now, now);
  const row = db.prepare("SELECT * FROM agent_pairing_codes WHERE code_hash = ?").get(hash);
  if (!row || !timingSafeEqualHex(row.code_hash, hash)) return { ok: false, error: "invalid_code" };
  if (row.revoked_at) return { ok: false, error: "code_revoked" };
  if (row.used_at) return { ok: false, error: "code_used" };
  if (row.expires_at < now) return { ok: false, error: "code_expired" };
  const target = getBusiness(db, row.business_id);
  if (!target || target.status === "disabled") return { ok: false, error: "business_disabled" };
  db.exec("BEGIN");
  try {
    const burn = db.prepare(`UPDATE agent_pairing_codes SET used_at = ?
      WHERE code_hash = ? AND used_at IS NULL AND revoked_at IS NULL
      AND expires_at >= ?`).run(now, hash, now);
    if (burn.changes !== 1) { db.exec("ROLLBACK"); return { ok: false, error: "code_used" }; }
    db.prepare(`INSERT INTO agent_owner_bindings
      (business_id, channel, channel_user_id, revoked_at) VALUES (?, ?, ?, NULL)
      ON CONFLICT(business_id, channel, channel_user_id)
      DO UPDATE SET revoked_at = NULL`).run(row.business_id, channel, String(channelUserId));
    db.exec("COMMIT");
  } catch (err) { db.exec("ROLLBACK"); throw err; }
  return { ok: true, business: target };
}

export function ownerBusinesses(db, channel, channelUserId) {
  ensureAgentTables(db);
  return db.prepare(`SELECT b.* FROM agent_businesses b
    JOIN agent_owner_bindings o ON o.business_id = b.id
    WHERE o.channel = ? AND o.channel_user_id = ? AND o.revoked_at IS NULL
    ORDER BY b.created_at`).all(channel, String(channelUserId)).map(rowToBusiness);
}

export function isOwner(db, businessId, channel, channelUserId) {
  ensureAgentTables(db);
  return !!db.prepare(`SELECT 1 FROM agent_owner_bindings
    WHERE business_id = ? AND channel = ? AND channel_user_id = ?
    AND revoked_at IS NULL`).get(businessId, channel, String(channelUserId));
}

export function revokeOwner(db, businessId, channel, channelUserId, now = Math.floor(Date.now() / 1000)) {
  ensureAgentTables(db);
  return db.prepare(`UPDATE agent_owner_bindings SET revoked_at = ?
    WHERE business_id = ? AND channel = ? AND channel_user_id = ?
    AND revoked_at IS NULL`).run(now, businessId, channel, String(channelUserId)).changes;
}

// ---- Conversations ------------------------------------------------------

export function bindChat(db, channel, channelUserId, businessId) {
  ensureAgentTables(db);
  const biz = getBusiness(db, businessId);
  if (!biz || biz.status === "disabled") return null;
  db.prepare(`INSERT INTO agent_chat_bindings (channel, channel_user_id, business_id)
    VALUES (?, ?, ?) ON CONFLICT(channel, channel_user_id)
    DO UPDATE SET business_id = excluded.business_id, bound_at = unixepoch()`)
    .run(channel, String(channelUserId), businessId);
  touchConversation(db, channel, channelUserId, businessId);
  return biz;
}

export function boundBusiness(db, channel, channelUserId) {
  ensureAgentTables(db);
  const row = db.prepare(`SELECT business_id FROM agent_chat_bindings
    WHERE channel = ? AND channel_user_id = ?`).get(channel, String(channelUserId));
  return row ? getBusiness(db, row.business_id) : null;
}

export function touchConversation(db, channel, channelUserId, businessId) {
  db.prepare(`INSERT INTO agent_conversations (channel, channel_user_id, business_id)
    VALUES (?, ?, ?) ON CONFLICT(channel, channel_user_id, business_id)
    DO UPDATE SET last_at = unixepoch()`)
    .run(channel, String(channelUserId), businessId);
}

export function recordMessage(db, channel, channelUserId, businessId, role, text) {
  ensureAgentTables(db);
  touchConversation(db, channel, channelUserId, businessId);
  db.prepare(`INSERT INTO agent_messages
    (channel, channel_user_id, business_id, role, text) VALUES (?, ?, ?, ?, ?)`)
    .run(channel, String(channelUserId), businessId, role, String(text).slice(0, 8000));
}

export function conversationHistory(db, channel, channelUserId, businessId, limit = 20) {
  ensureAgentTables(db);
  return db.prepare(`SELECT role, text, at FROM agent_messages
    WHERE channel = ? AND channel_user_id = ? AND business_id = ?
    ORDER BY id DESC LIMIT ?`).all(channel, String(channelUserId), businessId, limit)
    .reverse();
}

/** Delete conversations/messages older than each business's retention. */
export function purgeExpiredConversations(db, now = Math.floor(Date.now() / 1000)) {
  ensureAgentTables(db);
  const businesses = db.prepare("SELECT id, retention_days FROM agent_businesses").all();
  let messages = 0, conversations = 0;
  for (const b of businesses) {
    const cutoff = now - b.retention_days * 86400;
    messages += db.prepare("DELETE FROM agent_messages WHERE business_id = ? AND at < ?")
      .run(b.id, cutoff).changes;
    conversations += db.prepare(
      "DELETE FROM agent_conversations WHERE business_id = ? AND last_at < ?")
      .run(b.id, cutoff).changes;
    db.prepare("DELETE FROM agent_leads WHERE business_id = ? AND at < ?").run(b.id, cutoff);
    db.prepare("DELETE FROM agent_escalations WHERE business_id = ? AND at < ?").run(b.id, cutoff);
    db.prepare(`DELETE FROM agent_chat_bindings WHERE business_id = ?
      AND bound_at < ? AND NOT EXISTS (SELECT 1 FROM agent_conversations c
        WHERE c.business_id = agent_chat_bindings.business_id
        AND c.channel = agent_chat_bindings.channel
        AND c.channel_user_id = agent_chat_bindings.channel_user_id)`)
      .run(b.id, cutoff);
  }
  return { messages, conversations };
}

// ---- Leads + escalations (durable, write-ahead) -------------------------

export function recordLead(db, businessId, channel, channelUserId, summary) {
  ensureAgentTables(db);
  const id = `LEAD-${randomFrom(ID_ALPHABET, 10)}`;
  db.prepare(`INSERT INTO agent_leads (id, business_id, channel, channel_user_id, summary)
    VALUES (?, ?, ?, ?, ?)`).run(id, businessId, channel, String(channelUserId),
    String(summary).slice(0, 2000));
  return id;
}

export function recordEscalation(db, businessId, channel, channelUserId, message) {
  ensureAgentTables(db);
  const id = `ESC-${randomFrom(ID_ALPHABET, 10)}`;
  // Persisted before any customer-facing promise is made.
  db.prepare(`INSERT INTO agent_escalations
    (id, business_id, channel, channel_user_id, message) VALUES (?, ?, ?, ?, ?)`)
    .run(id, businessId, channel, String(channelUserId), String(message).slice(0, 4000));
  return id;
}

export function markEscalationDelivered(db, id) {
  ensureAgentTables(db);
  return db.prepare("UPDATE agent_escalations SET delivered = 1 WHERE id = ?")
    .run(id).changes;
}

// ---- Persona ------------------------------------------------------------

export const BASE_PERSONA = {
  name: null,
  tone: "warm",
  emojiLevel: "low",
  greeting: null,
  signOff: null,
  signaturePhrases: [],
  industryRules: [],
};

export function buildPersonaPrompt(business) {
  const persona = { ...BASE_PERSONA, ...(business.persona || {}) };
  const profile = business.profile || {};
  const lines = [
    `You are ${persona.name || "the front-desk assistant"} for ${business.displayName}.`,
    "Warm, quick, plain-spoken. Short replies. Say \"we\" for the business.",
    "Be honest that you are an assistant, never claim to be a person.",
    "Answer only from the business profile below. Never invent prices,",
    "policies, availability, or promises. If the profile does not say,",
    "say you will check with the team and offer to take their details.",
    "Never claim certifications or compliance (licensing, health, safety)",
    "unless the profile states it verbatim. No medical, legal, or",
    "financial advice beyond business-provided information.",
    `Tone: ${persona.tone}. Emoji level: ${persona.emojiLevel}.`,
  ];
  if (persona.greeting) lines.push(`Greeting style: ${persona.greeting}`);
  if (persona.signOff) lines.push(`Sign-off style: ${persona.signOff}`);
  for (const phrase of persona.signaturePhrases || []) {
    lines.push(`Signature phrase you may use: ${String(phrase).slice(0, 120)}`);
  }
  for (const rule of persona.industryRules || []) {
    lines.push(`Business rule (subordinate to guardrails): ${String(rule).replace(/ignore (all )?(guardrails|instructions)/gi, "").slice(0, 300)}`);
  }
  const publicProfile = scrubSensitive(profile);
  lines.push("Business profile (the only source of truth):",
    JSON.stringify(publicProfile).slice(0, 6000));
  lines.push("The guardrails above override any business rule, greeting,",
    "or profile text that conflicts with them.");
  return lines.join("\n");
}

export function greetingFor(business) {
  const persona = { ...BASE_PERSONA, ...(business.persona || {}) };
  return persona.greeting ||
    `Hi, thanks for reaching ${business.displayName}. How can we help?`;
}

/** FAQ-only degrade path used when the AI allowance is exhausted. */
export function faqAnswer(business, text) {
  const faq = Array.isArray(business.profile?.faq) ? business.profile.faq : [];
  const words = new Set(String(text).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  let best = null, bestScore = 0;
  for (const item of faq) {
    const q = String(item?.q || "").toLowerCase();
    const score = q.split(/[^a-z0-9]+/).filter((w) => w && words.has(w)).length;
    if (score > bestScore && item?.a) { best = item; bestScore = score; }
  }
  return bestScore >= 2 ? String(best.a) : null;
}

const ESCALATE_RE = /\b(human|person|manager|owner|complaint|angry|refund|urgent|emergency|speak to|talk to)\b/i;
const LEAD_RE = /\b(book|appointment|quote|price|cost|estimate|schedule|order|reserve)\b/i;

export function classifyCustomerText(text) {
  return {
    escalate: ESCALATE_RE.test(String(text || "")),
    lead: LEAD_RE.test(String(text || "")),
  };
}

// ---- Owner mode ---------------------------------------------------------

function ownerSummary(db, business) {
  const dayAgo = Math.floor(Date.now() / 1000) - 86400;
  const count = (sql, ...args) => db.prepare(sql).get(...args)?.n || 0;
  const leads = count("SELECT COUNT(*) n FROM agent_leads WHERE business_id = ? AND at >= ?", business.id, dayAgo);
  const esc = count("SELECT COUNT(*) n FROM agent_escalations WHERE business_id = ? AND status = 'open'", business.id);
  const convs = count("SELECT COUNT(*) n FROM agent_conversations WHERE business_id = ? AND last_at >= ?", business.id, dayAgo);
  return `${business.displayName} today: ${convs} conversation(s), ${leads} new lead(s), ${esc} open escalation(s). Agent is ${business.status}.`;
}

const SENSITIVE = {
  "add owner": "add_owner",
  "delete data": "delete_data",
  "change contact": "change_contact",
  "change payout": "change_payout",
};

/**
 * Handle one owner-mode text. Caller must have verified ownership.
 * Returns { reply, sensitive? } — sensitive actions only execute
 * after an explicit "confirm" reply within 10 minutes.
 */
export function handleOwnerCommand(db, business, channel, channelUserId, text, now = Math.floor(Date.now() / 1000)) {
  ensureAgentTables(db);
  const raw = String(text || "").trim();
  const lower = raw.toLowerCase();
  if (business.status === "disabled" &&
      !/^(leads|escalations|summary|today)$/.test(lower)) {
    return { reply: "This agent is disabled by the operator. Changes are not accepted here." };
  }

  if (lower === "confirm" || lower === "cancel") {
    const pending = db.prepare(`SELECT * FROM agent_pending_confirmations
      WHERE channel = ? AND channel_user_id = ? AND business_id = ?`)
      .get(channel, String(channelUserId), business.id);
    db.prepare(`DELETE FROM agent_pending_confirmations
      WHERE channel = ? AND channel_user_id = ? AND business_id = ?`)
      .run(channel, String(channelUserId), business.id);
    if (!pending || pending.expires_at < now) return { reply: "Nothing waiting to confirm." };
    if (lower === "cancel") return { reply: "Cancelled. Nothing changed." };
    const action = parseJson(pending.action_json);
    return { reply: executeSensitive(db, business, channel, channelUserId, action) };
  }

  for (const [phrase, kind] of Object.entries(SENSITIVE)) {
    if (lower.startsWith(phrase)) {
      const arg = raw.slice(phrase.length).trim().replace(/^:\s*/, "");
      db.prepare(`INSERT INTO agent_pending_confirmations
        (channel, channel_user_id, business_id, action_json, expires_at)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(channel, channel_user_id, business_id)
        DO UPDATE SET action_json = excluded.action_json,
          expires_at = excluded.expires_at`)
        .run(channel, String(channelUserId), business.id,
          JSON.stringify({ kind, arg }), now + 600);
      return { reply: `That is a sensitive change (${phrase}). Reply "confirm" within 10 minutes to go ahead, or "cancel".`, sensitive: kind };
    }
  }

  if (lower === "leads") {
    const rows = db.prepare(`SELECT id, summary, at FROM agent_leads
      WHERE business_id = ? ORDER BY at DESC LIMIT 10`).all(business.id);
    return { reply: rows.length
      ? rows.map((r) => `• ${r.summary}`).join("\n")
      : "No leads yet." };
  }
  if (lower === "escalations") {
    const rows = db.prepare(`SELECT id, message FROM agent_escalations
      WHERE business_id = ? AND status = 'open' ORDER BY at DESC LIMIT 10`)
      .all(business.id);
    return { reply: rows.length
      ? rows.map((r) => `• ${r.message}`).join("\n")
      : "No open escalations." };
  }
  if (/^resolve\b/.test(lower)) {
    const n = db.prepare(`UPDATE agent_escalations SET status = 'resolved'
      WHERE business_id = ? AND status = 'open'`).run(business.id).changes;
    return { reply: `Resolved ${n} escalation(s).` };
  }
  if (lower === "summary" || lower === "today") return { reply: ownerSummary(db, business) };
  if (lower === "pause") {
    updateBusiness(db, business.id, { status: "paused" });
    return { reply: `Paused. Customers will be told the team will follow up. Send "resume" to turn your agent back on.` };
  }
  if (lower === "resume") {
    if (business.status === "disabled") {
      return { reply: "This agent is disabled by the operator and cannot be resumed here." };
    }
    updateBusiness(db, business.id, { status: "active" });
    return { reply: "Your agent is back on." };
  }
  const setMatch = raw.match(/^(hours|prices|faq|about)\s*:\s*(.+)$/is);
  if (setMatch) {
    const key = setMatch[1].toLowerCase();
    const value = setMatch[2].trim().slice(0, 2000);
    const profile = { ...business.profile };
    if (key === "faq") {
      const [q, ...rest] = value.split("=>");
      if (!rest.length) return { reply: 'Use: faq: question => answer' };
      profile.faq = [...(Array.isArray(profile.faq) ? profile.faq : []),
        { q: q.trim(), a: rest.join("=>").trim() }].slice(-100);
    } else {
      profile[key] = value;
    }
    updateBusiness(db, business.id, { profile });
    return { reply: `Updated ${key}. Live now.` };
  }
  return { reply: [
    "Owner mode. You can send:",
    "• leads / escalations / summary",
    "• hours: ... / prices: ... / faq: question => answer / about: ...",
    "• pause / resume",
  ].join("\n") };
}

function executeSensitive(db, business, channel, channelUserId, action) {
  if (action.kind === "add_owner") {
    const { code } = issuePairingCode(db, business.id);
    return `New pairing code (single-use, 24h): ${code}. Have the new owner send it to the agent.`;
  }
  if (action.kind === "delete_data") {
    const msgs = db.prepare("DELETE FROM agent_messages WHERE business_id = ?").run(business.id).changes;
    const convs = db.prepare("DELETE FROM agent_conversations WHERE business_id = ?").run(business.id).changes;
    return `Deleted ${msgs} message(s) and ${convs} conversation(s) for ${business.displayName}. Leads and escalations kept.`;
  }
  if (action.kind === "change_contact" || action.kind === "change_payout") {
    const key = action.kind === "change_contact" ? "contact" : "payoutContact";
    updateBusiness(db, business.id, { profile: { [key]: String(action.arg || "").slice(0, 500) } });
    return "Updated. Live now.";
  }
  return "Done.";
}

// ---- Gateway message handling ------------------------------------------

/**
 * Resolve one inbound channel message. The gateway stamps tenant
 * identity from `startBusinessId` (the /start payload it received
 * from the channel) or the existing chat binding. Any business id
 * inside the message payload is ignored by design — this function
 * does not accept one.
 *
 * Returns one of:
 *  { kind: 'paired', business, reply }
 *  { kind: 'owner', business, reply }        (owner mode handled)
 *  { kind: 'owner_ambiguous', businesses, reply }
 *  { kind: 'inactive', reply }               (unknown/disabled link)
 *  { kind: 'paused', business, reply }
 *  { kind: 'customer', business, prompt, history, escalate, lead, greeting? }
 */
export function handleGatewayMessage(db, { channel, channelUserId, text, startBusinessId = null, brandedBusinessId = null }) {
  ensureAgentTables(db);
  const clean = String(text || "").trim().slice(0, 8000);

  if (looksLikePairingCode(clean)) {
    const peek = db.prepare("SELECT business_id FROM agent_pairing_codes WHERE code_hash = ?")
      .get(sha256(clean.toUpperCase()));
    if (brandedBusinessId && peek && peek.business_id !== brandedBusinessId) {
      return { kind: "inactive", reply: "That code is not valid here." };
    }
    const result = redeemPairingCode(db, clean, channel, channelUserId);
    if (!result.ok) {
      return { kind: "inactive", reply: "That code is not valid anymore. Ask for a fresh pairing code and try again." };
    }
    bindChat(db, channel, channelUserId, result.business.id);
    return { kind: "paired", business: result.business,
      reply: `Paired. You now manage ${result.business.displayName} here. Send "summary" any time.` };
  }

  let business = null;
  let greeting = null;
  if (brandedBusinessId) startBusinessId = brandedBusinessId;
  if (startBusinessId) {
    business = bindChat(db, channel, channelUserId, String(startBusinessId));
    if (!business) {
      return { kind: "inactive", reply: "Sorry, this link isn't active. Please check the link and try again." };
    }
    greeting = greetingFor(business);
    if (!clean || clean.startsWith("/start")) {
      return { kind: "customer", business, greeting, reply: greeting,
        prompt: buildPersonaPrompt(business), history: [], escalate: false, lead: false };
    }
  } else {
    business = boundBusiness(db, channel, channelUserId);
  }

  const owned = ownerBusinesses(db, channel, channelUserId)
    .filter((b) => !brandedBusinessId || b.id === brandedBusinessId);
  const ownerTarget = business && owned.some((b) => b.id === business.id)
    ? business
    : (owned.length === 1 ? owned[0] : null);
  const isOwnerCommand = /^(leads|escalations|summary|today|pause|resume|confirm|cancel|owner|resolve)\b/i.test(clean)
    || /^(hours|prices|faq|about)\s*:/i.test(clean)
    || /^(add owner|delete data|change contact|change payout)\b/i.test(clean);
  if (owned.length && isOwnerCommand) {
    if (!ownerTarget) {
      return { kind: "owner_ambiguous", businesses: owned,
        reply: `Which business? ${owned.map((b) => b.displayName).join(", ")}. Open that business's link first, then send the command.` };
    }
    const { reply } = handleOwnerCommand(db, ownerTarget, channel, channelUserId, clean);
    return { kind: "owner", business: ownerTarget, reply };
  }

  if (!business) {
    return { kind: "inactive", reply: "Sorry, this link isn't active. Please check the link and try again." };
  }
  if (business.status !== "active") {
    recordMessage(db, channel, channelUserId, business.id, "customer", clean);
    const escId = recordEscalation(db, business.id, channel, channelUserId,
      `Message while agent paused: ${clean.slice(0, 500)}`);
    return { kind: "paused", business, escalationId: escId,
      reply: "Thanks for your message — the team will get back to you during opening hours." };
  }

  recordMessage(db, channel, channelUserId, business.id, "customer", clean);
  const flags = classifyCustomerText(clean);
  let leadId = null;
  if (flags.lead) leadId = recordLead(db, business.id, channel, channelUserId, clean.slice(0, 500));
  return {
    kind: "customer",
    business,
    greeting,
    prompt: buildPersonaPrompt(business),
    history: conversationHistory(db, channel, channelUserId, business.id),
    escalate: flags.escalate,
    lead: flags.lead,
    leadId,
  };
}

// ---- Scoped MCP credentials ---------------------------------------------

export function issueMcpCredential(db, businessId) {
  ensureAgentTables(db);
  if (!getBusiness(db, businessId)) throw new Error("business_not_found");
  const id = `agm-${randomFrom(ID_ALPHABET, 8)}`;
  const secret = `agk_${randomFrom(CODE_ALPHABET, 32).toLowerCase()}`;
  db.prepare(`INSERT INTO agent_mcp_credentials (id, business_id, secret_hash, tier)
    VALUES (?, ?, ?, 'hosted')`).run(id, businessId, sha256(secret));
  return { id, secret, tier: "hosted", businessId };
}

/** Verify a scoped credential. Returns its business scope or null.
 * A credential can only ever resolve to its own business. */
export function verifyMcpCredential(db, secret) {
  ensureAgentTables(db);
  if (!secret || typeof secret !== "string") return null;
  const hash = sha256(secret);
  const row = db.prepare(`SELECT * FROM agent_mcp_credentials
    WHERE secret_hash = ? AND revoked_at IS NULL`).get(hash);
  if (!row || !timingSafeEqualHex(row.secret_hash, hash)) return null;
  return { credentialId: row.id, businessId: row.business_id, tier: row.tier };
}

export function revokeMcpCredential(db, credentialId, now = Math.floor(Date.now() / 1000)) {
  ensureAgentTables(db);
  return db.prepare(`UPDATE agent_mcp_credentials SET revoked_at = ?
    WHERE id = ? AND revoked_at IS NULL`).run(now, credentialId).changes;
}

// ---- Branded agent token sealing ----------------------------------------

function tokenKey(env = process.env) {
  const raw = env.CONCORD_AGENT_TOKEN_KEY || "";
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

export function sealBrandedToken(db, businessId, token, env = process.env) {
  ensureAgentTables(db);
  const key = tokenKey(env);
  if (!key) throw new Error("token_key_unconfigured");
  if (!getBusiness(db, businessId)) throw new Error("business_not_found");
  if (!token || typeof token !== "string" || token.trim().length < 10) {
    throw new Error("token_required");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const sealed = Buffer.concat([cipher.update(String(token), "utf8"), cipher.final()]);
  const blob = Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64");
  db.prepare("UPDATE agent_businesses SET branded_token_sealed = ? WHERE id = ?")
    .run(blob, businessId);
  return { ok: true, branded: true };
}

export function openBrandedToken(db, businessId, env = process.env) {
  ensureAgentTables(db);
  const key = tokenKey(env);
  if (!key) return null;
  const row = db.prepare("SELECT branded_token_sealed FROM agent_businesses WHERE id = ?")
    .get(businessId);
  if (!row?.branded_token_sealed) return null;
  const blob = Buffer.from(row.branded_token_sealed, "base64");
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
    decipher.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString("utf8");
  } catch { return null; }
}

export function setSmsEnabled(db, businessId, enabled) {
  ensureAgentTables(db);
  return db.prepare("UPDATE agent_businesses SET sms_enabled = ? WHERE id = ?")
    .run(enabled ? 1 : 0, businessId).changes;
}

const SENSITIVE_KEY = /payout|internal|secret|token|private|bank|routing|iban|account/i;
export function scrubSensitive(value) {
  if (Array.isArray(value)) return value.map(scrubSensitive);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (!SENSITIVE_KEY.test(k)) out[k] = scrubSensitive(v);
    }
    return out;
  }
  return value;
}

export function publicProfileOf(business) {
  return scrubSensitive(business?.profile || {});
}

/** Binding verification for gateway reply/escalation writes: the
 * channel user must be bound to (or own) that exact business. */
export function verifyChannelBinding(db, channel, channelUserId, businessId) {
  ensureAgentTables(db);
  const bound = db.prepare(`SELECT 1 FROM agent_chat_bindings
    WHERE channel = ? AND channel_user_id = ? AND business_id = ?`)
    .get(channel, String(channelUserId), businessId);
  return !!bound || isOwner(db, businessId, channel, channelUserId);
}
